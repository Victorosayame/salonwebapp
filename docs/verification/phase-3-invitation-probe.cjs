/* Readiness probe only. No HTTP routes or application service implementation. */
const assert = require('node:assert/strict');
const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const mongoose = require('mongoose');
const { deployDatabaseIndexes } = require('../../backend/dist/database/migrations');
const { probeTransactions } = require('../../backend/dist/database/migration-record');
const { runTransactionWithRetry } = require('../../backend/dist/core/transaction');
const { AuthInvitationSchema, AuthChallengeSchema } = require('../../backend/dist/auth/auth.schemas');
const { ObjectId } = mongoose.Types;
const target = 'salon_test_002';
const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
const stage = { name: 'preflight' };
const owned = new Map();
const id = () => new ObjectId();
const own = (collection) => {
  const key = id();
  if (!owned.has(collection)) owned.set(collection, []);
  owned.get(collection).push(key);
  return key;
};
const digest = (input) => createHash('sha256').update(input).digest();
const secret = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { selector: randomBytes(16).toString('base64url'), verifier, verifierHash: digest(verifier) };
};
const expires = () => new Date(Date.now() + 3_600_000);
const pass = (name) => console.log('PASS', name);
const denied = () => new Error('PROBE_DENIED');

async function main() {
  const appUri = process.env.MONGODB_URI;
  assert(uri && appUri && uri !== appUri && process.env.AUTH_PERSISTENCE_TEST_DATABASE === target);
  assert.match(uri, /^mongodb(?:\+srv)?:\/\/[^/]+\/salon_test_002(?:\?|$)/);
  const MongoClient = mongoose.mongo.MongoClient;
  assert.equal(new MongoClient(uri).options.dbName, target);
  assert.notEqual(new MongoClient(appUri).options.dbName, target);
  const conn = mongoose.createConnection(uri, {
    autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000, socketTimeoutMS: 15000,
  });
  let ledger;
  let db;
  try {
    await conn.asPromise();
    db = conn.db;
    assert.equal(db.databaseName, target);
    const verify = async () => {
      assert.deepEqual(await deployDatabaseIndexes(db, 'verify', 'phase-3-readiness'), { created: 0, verified: 39 });
      return db.collection('databaseMigrations').find().sort({ migrationId: 1 }).toArray();
    };
    ledger = await verify();
    assert.deepEqual(ledger.map((row) => row.migrationId), ['0001-core-indexes', '0002-auth-indexes']);
    await probeTransactions(conn);
    pass('preflight: exact target, 39 indexes, two migration records, insert-and-abort');
    const invites = db.collection('authInvitations');
    const challenges = db.collection('authChallenges');
    const emailProofs = db.collection('emailVerificationTokens');
    const memberships = db.collection('memberships');
    const tx = (work) => runTransactionWithRetry(conn, work);
    const businessId = id();
    const otherBusinessId = id();
    const userId = id();
    const inviterId = id();
    const membershipId = own('memberships');
    const email = `fixture-${membershipId}@example.invalid`;
    const proposal = (credential) => ({
      _id: own('authInvitations'), businessId, membershipId, userId, invitedByUserId: inviterId,
      selector: credential.selector, verifierHash: credential.verifierHash, status: 'PENDING',
      emailNormalizedSnapshot: email, displayNameSnapshot: 'Fictional probe', rolesSnapshot: ['MANAGER'],
      expiresAt: expires(), schemaVersion: 1, createdAt: new Date(), updatedAt: new Date(),
    });
    const Invitation = conn.model('ProbeInvitation', AuthInvitationSchema);
    const Challenge = conn.model('ProbeChallenge', AuthChallengeSchema);
    const oldSecret = secret();
    const old = proposal(oldSecret);
    await new Invitation(old).validate();
    stage.name = 'initial invitation';
    await tx(async (session) => {
      await memberships.insertOne({
        _id: membershipId, businessId, userId, roles: ['MANAGER'], status: 'INVITED',
        history: [], schemaVersion: 1, createdAt: new Date(), updatedAt: new Date(),
      }, { session });
      await invites.insertOne(old, { session });
    });
    pass('1 initial invitation and invited membership commit');
    const makeChallenge = async (invitation) => {
      const credential = secret();
      const row = {
        _id: own('authChallenges'), businessId, membershipId, userId,
        type: 'SECOND_FACTOR', selector: credential.selector, verifierHash: credential.verifierHash,
        passwordProofFingerprint: digest('synthetic readiness proof'), passwordVerifiedAt: new Date(),
        expiresAt: expires(), attempts: 0, maxAttempts: 5, consumedAt: null, revokedAt: null,
        schemaVersion: 1,
      };
      await new Challenge(row).validate();
      // Approved additive field is absent from the current strict Mongoose schema.
      await challenges.insertOne({ ...row, onboardingInvitationId: invitation._id });
      return row._id;
    };
    const oldChallengeId = await makeChallenge(old);
    const oldProofId = own('emailVerificationTokens');
    const emailProofSecret = secret();
    await emailProofs.insertOne({
      _id: oldProofId, businessId, membershipId, userId, invitationId: old._id,
      selector: emailProofSecret.selector, verifierHash: emailProofSecret.verifierHash,
      emailNormalizedSnapshot: email, purpose: 'INVITATION_ACCEPTANCE',
      usedAt: null, revokedAt: null, expiresAt: expires(), schemaVersion: 1,
    });
    const replacementSecret = secret();
    const replacement = proposal(replacementSecret);
    await new Invitation(replacement).validate();
    const replace = (fail = false) => tx(async (session) => {
      const now = new Date();
      assert.equal((await invites.updateOne(
        { _id: old._id, businessId, membershipId, status: 'PENDING' },
        { $set: { status: 'REVOKED', revokedAt: now, revokedByUserId: inviterId } }, { session },
      )).modifiedCount, 1);
      await challenges.updateOne(
        { _id: oldChallengeId, businessId, membershipId, onboardingInvitationId: old._id, revokedAt: null },
        { $set: { revokedAt: now } }, { session },
      );
      await emailProofs.updateOne(
        { _id: oldProofId, businessId, membershipId, invitationId: old._id, usedAt: null, revokedAt: null },
        { $set: { revokedAt: now } }, { session },
      );
      if (fail) throw new Error('PROBE_ROLLBACK');
      await invites.insertOne(replacement, { session });
    });
    stage.name = 'rollback injection before replacement insert';
    await assert.rejects(replace(true), /PROBE_ROLLBACK/);
    const checkRollback = async () => {
      assert.equal((await invites.findOne({ _id: old._id })).status, 'PENDING');
      assert.equal(await invites.countDocuments({ _id: replacement._id }), 0);
      assert.equal((await challenges.findOne({ _id: oldChallengeId })).revokedAt, null);
      assert.equal((await emailProofs.findOne({ _id: oldProofId })).revokedAt, null);
    };
    await checkRollback();
    pass('9 rollback preserves old invitation and challenge');
    stage.name = 'pending-slot handoff';
    try {
      await replace();
    } catch (error) {
      await checkRollback();
      if (error.code === 11000 && error.keyPattern?.businessId === 1 &&
          error.keyPattern?.membershipId === 1) {
        console.log('CONFLICT E11000 auth_invitation_pending_unique; rollback confirmed');
      }
      throw error;
    }
    pass('2 reissue commits against existing pending-slot index');
    assert(!old._id.equals(replacement._id));
    assert.notEqual(old.selector, replacement.selector);
    assert.equal(await invites.countDocuments({ businessId, membershipId, status: 'PENDING' }), 1);
    pass('3 replacement has a new ID and selector with the same membership');

    const accept = (scope, credential) => tx(async (session) => {
      const row = await invites.findOne({
        businessId: scope, membershipId, userId, emailNormalizedSnapshot: email,
        selector: credential.selector, status: 'PENDING', expiresAt: { $gt: new Date() },
      }, { session, promoteBuffers: true });
      if (!row || !timingSafeEqual(row.verifierHash, digest(credential.verifier))) throw denied();
      const updated = await invites.updateOne(
        { _id: row._id, businessId: scope, selector: row.selector, status: 'PENDING', expiresAt: { $gt: new Date() } },
        { $set: { status: 'ACCEPTED', acceptedAt: new Date() } }, { session },
      );
      if (updated.modifiedCount !== 1) throw denied();
    });
    stage.name = 'scoped acceptance';
    await assert.rejects(accept(businessId, oldSecret), /PROBE_DENIED/);
    assert.equal(await emailProofs.countDocuments({ _id: oldProofId, revokedAt: null }), 0);
    pass('4 superseded invitation credential rejected');
    await assert.rejects(accept(otherBusinessId, replacementSecret), /PROBE_DENIED/);
    pass('10 foreign business cannot accept valid replacement credential');
    const race = await Promise.allSettled([accept(businessId, replacementSecret), accept(businessId, replacementSecret)]);
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    assert.match(race.find((r) => r.status === 'rejected').reason.message, /PROBE_DENIED/);
    assert.equal((await memberships.findOne({ _id: membershipId })).status, 'INVITED');
    pass('8 concurrent acceptance commits once and leaves membership invited');

    // Seed the post-email-verification fixture state. The probe does not implement email verification.
    await invites.updateOne({ _id: replacement._id, businessId, status: 'ACCEPTED' },
      { $set: { emailVerifiedAt: new Date() } });
    const newChallengeId = await makeChallenge(replacement);
    const activate = (challengeId, scope) => tx(async (session) => {
      const now = new Date();
      const challenge = await challenges.findOne({
        _id: challengeId, businessId: scope, membershipId, userId,
        consumedAt: null, revokedAt: null, expiresAt: { $gt: now },
      }, { session });
      if (!challenge) throw denied();
      const invite = await invites.findOne({
        _id: challenge.onboardingInvitationId, businessId: scope, membershipId, userId,
        emailNormalizedSnapshot: email, status: 'ACCEPTED', revokedAt: null,
        emailVerifiedAt: { $type: 'date' }, expiresAt: { $gt: now },
      }, { session });
      if (!invite) throw denied();
      assert.equal((await challenges.updateOne({ _id: challengeId, consumedAt: null, revokedAt: null },
        { $set: { consumedAt: now } }, { session })).modifiedCount, 1);
      assert.equal((await memberships.updateOne({ _id: membershipId, businessId: scope, userId, status: 'INVITED' },
        { $set: { status: 'ACTIVE', activatedAt: now } }, { session })).modifiedCount, 1);
      await invites.updateOne({ _id: invite._id, businessId: scope, status: 'ACCEPTED' },
        { $set: { onboardingCompletedAt: now } }, { session });
    });
    stage.name = 'challenge activation';
    await assert.rejects(activate(oldChallengeId, businessId), /PROBE_DENIED/);
    pass('5 superseded challenge rejected');
    await activate(newChallengeId, businessId);
    await assert.rejects(activate(newChallengeId, businessId), /PROBE_DENIED/);
    pass('6 new challenge activates once and replay fails');
    const duplicateId = own('memberships');
    await assert.rejects(memberships.insertOne({
      _id: duplicateId, businessId, userId, status: 'ACTIVE', roles: ['MANAGER'],
    }), (error) => error.code === 11000 && error.keyPattern?.businessId === 1 && error.keyPattern?.userId === 1);
    assert.equal(await memberships.countDocuments({ businessId, userId, status: 'ACTIVE' }), 1);
    pass('7 existing membership unique index rejects a duplicate active membership');
  } finally {
    try {
      if (ledger) {
        for (const [collection, ids] of [...owned].reverse()) {
          await db.collection(collection).deleteMany({ _id: { $in: ids } });
          assert.equal(await db.collection(collection).countDocuments({ _id: { $in: ids } }), 0);
        }
        assert.deepEqual(await db.collection('databaseMigrations').find().sort({ migrationId: 1 }).toArray(), ledger);
        assert.deepEqual(await deployDatabaseIndexes(db, 'verify', 'phase-3-readiness'), { created: 0, verified: 39 });
        pass('postflight: run fixtures absent, migration records identical, 39 indexes verified');
      }
    } finally {
      await conn.close();
    }
  }
}

main().catch((error) => {
  // Never emit driver messages, URIs, selectors or fixture secrets.
  console.error('FAIL', stage.name, error.name, error.code ?? 'no error code');
  process.exitCode = 1;
});
