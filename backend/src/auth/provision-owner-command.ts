import 'reflect-metadata';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import mongoose from 'mongoose';

import { Business, BusinessSchema } from '../businesses/business.schema';
import {
  BusinessProvisioningService,
  type BootstrapBusinessInput,
} from '../core/business-provisioning.service';
import { BusinessStatus } from '../core/core.enums';
import { deployDatabaseIndexes } from '../database/migrations';
import { Membership, MembershipSchema } from '../memberships/membership.schema';
import { normalizeNigerianPhone, User, UserSchema } from '../users/user.schema';
import { normalizeAuthEmail } from './auth.validation';
import { hashInitialPassword } from './initial-password-policy';

type OwnerSettings = {
  business: BootstrapBusinessInput['business'];
  owner: { email: string; displayName: string };
};

export async function readOwnerPassword(): Promise<string> {
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw new Error('Protected interactive terminal required.');
  // A terminal readline instance masks all rendered input through a sink.
  const sink = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const terminal = createInterface({
    input: process.stdin,
    output: sink,
    terminal: true,
    historySize: 0,
  });
  const abort = new AbortController();
  terminal.on('SIGINT', () => abort.abort());
  terminal.on('close', () => abort.abort());
  process.stderr.write('Initial owner password: ');
  try {
    return await terminal.question('', { signal: abort.signal });
  } finally {
    terminal.close();
    sink.destroy();
    process.stderr.write('\n');
  }
}

export async function provisionFirstOwner(
  connection: mongoose.Connection,
  configuredSlug: string,
  input: OwnerSettings,
  readPassword: () => Promise<string>,
) {
  const email = normalizeAuthEmail(input.owner.email);
  if (!email || input.business.slug !== configuredSlug)
    throw new Error('Invalid owner or business settings.');
  const businesses = connection.model<Business>(Business.name, BusinessSchema);
  const users = connection.model<User>(User.name, UserSchema);
  const memberships = connection.model<Membership>(
    Membership.name,
    MembershipSchema,
  );
  await new users({
    displayName: input.owner.displayName,
    emailNormalized: email,
  }).validate();
  if (
    (await businesses.exists({ slug: configuredSlug })) ||
    (await users.exists({ emailNormalized: email }))
  )
    throw new Error('Initial provisioning is not permitted.');
  const contact = input.business.contact;
  await new businesses({
    ...input.business,
    status: BusinessStatus.Active,
    currency: 'NGN',
    contact: {
      ...contact,
      phoneE164: normalizeNigerianPhone(contact.phoneE164),
      whatsappE164: contact.whatsappE164
        ? normalizeNigerianPhone(contact.whatsappE164)
        : null,
    },
  }).validate();
  const passwordHash = await hashInitialPassword(await readPassword());
  const provisioner = new BusinessProvisioningService(
    connection,
    businesses,
    users,
    memberships,
  );
  const result = await provisioner.bootstrap({
    business: input.business,
    owner: { email, displayName: input.owner.displayName, passwordHash },
  });
  return {
    businessId: result.business._id.toHexString(),
    ownerId: result.owner._id.toHexString(),
  };
}

async function main() {
  const uri = process.env.OWNER_PROVISIONING_MONGODB_URI;
  const name = process.env.OWNER_PROVISIONING_DATABASE;
  const slug = process.env.DEFAULT_BUSINESS_SLUG;
  if (
    !uri ||
    !name ||
    !slug ||
    process.argv.length !== 3 ||
    !process.stdin.isTTY ||
    !process.stderr.isTTY ||
    new mongoose.mongo.MongoClient(uri).options.dbName !== name
  )
    throw new Error('Invalid deployment configuration.');
  const settings: unknown = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const input = settings as OwnerSettings;
  if (
    !input ||
    !input.business ||
    !input.owner ||
    Object.keys(input).some((key) => key !== 'business' && key !== 'owner') ||
    Object.keys(input.owner).some(
      (key) => key !== 'email' && key !== 'displayName',
    ) ||
    typeof input.owner.email !== 'string' ||
    typeof input.owner.displayName !== 'string' ||
    input.business.slug !== slug
  )
    throw new Error('Invalid provisioning settings.');
  const connection = mongoose.createConnection(uri, {
    autoCreate: false,
    autoIndex: false,
    serverSelectionTimeoutMS: 10000,
  });
  try {
    await connection.asPromise();
    if (connection.db?.databaseName !== name)
      throw new Error('Unexpected database.');
    await deployDatabaseIndexes(
      connection.db,
      'verify',
      'owner-provision-preflight',
    );
    console.log(
      await provisionFirstOwner(connection, slug, input, readOwnerPassword),
    );
  } finally {
    await connection.close();
  }
}

if (typeof require !== 'undefined' && require.main === module)
  void main().catch(() => {
    console.error(
      'Owner provisioning failed. Check the terminal, allowed database, settings and initial password policy.',
    );
    process.exitCode = 1;
  });
