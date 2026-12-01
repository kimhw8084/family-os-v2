-- Generated from better-auth@1.7.28 and @better-auth/passkey@1.7.28.
-- Regenerate with: npm run auth:schema:update
-- Better Auth account.password is only the Family OS login credential; financial and retailer credentials are not collected.
create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);

create table "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

create table "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);

create table "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

create table "passkey" ("id" text not null primary key, "name" text, "publicKey" text not null, "userId" text not null references "user" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null, "deviceType" text not null, "backedUp" integer not null, "transports" text, "createdAt" date, "aaguid" text);

create index "session_userId_idx" on "session" ("userId");

create index "account_userId_idx" on "account" ("userId");

create index "verification_identifier_idx" on "verification" ("identifier");

create index "passkey_userId_idx" on "passkey" ("userId");

create index "passkey_credentialID_idx" on "passkey" ("credentialID");

ALTER TABLE household_invites ADD COLUMN intended_email TEXT;
CREATE UNIQUE INDEX one_active_invite_per_email
  ON household_invites(household_id, lower(intended_email))
  WHERE intended_email IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL;

CREATE TABLE system_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE session_household_selection (
  session_id TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(household_id) ON DELETE CASCADE,
  session_epoch INTEGER NOT NULL CHECK (session_epoch > 0),
  updated_at TEXT NOT NULL,
  UNIQUE (session_id, user_id)
);
CREATE INDEX session_household_lookup ON session_household_selection(user_id, household_id, session_epoch);
