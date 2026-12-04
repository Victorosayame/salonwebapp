export function isolatedTestDatabaseName(uri: string): string {
  // Require an explicit database path. Credentials with reserved characters
  // must be percent encoded, as they are in standard MongoDB connection URIs.
  const match =
    /^mongodb(?:\+srv)?:\/\/[^/?#]+\/(salon_test_[a-z0-9]{1,32})(?:\?[^#]*)?$/.exec(
      uri,
    );
  if (!match) {
    throw new Error(
      'Use an explicit MongoDB test database named salon_test_<runid>.',
    );
  }
  return match[1];
}
