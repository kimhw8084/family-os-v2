import { NotFoundError, UnauthorizedError, resolvePrincipal } from '../authz/index.mjs';

export class HouseholdSelectionRequired extends Error {
  constructor() {
    super('Choose an active household before accessing household data');
    this.name = 'HouseholdSelectionRequired';
    this.status = 409;
    this.code = 'household_selection_required';
  }
}

function identityFromSession(session) {
  const userId = session?.user?.id;
  const sessionId = session?.session?.id;
  if (typeof userId !== 'string' || typeof sessionId !== 'string') throw new UnauthorizedError();
  return { userId, sessionId };
}

export function bindSessionHousehold(db, session, householdId, { now = new Date().toISOString() } = {}) {
  const { userId, sessionId } = identityFromSession(session);
  const membership = db.prepare(`SELECT session_epoch FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
    .get(householdId, userId);
  if (!membership) throw new NotFoundError();
  db.prepare(`INSERT INTO session_household_selection (session_id, user_id, household_id, session_epoch, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET user_id = excluded.user_id, household_id = excluded.household_id,
        session_epoch = excluded.session_epoch, updated_at = excluded.updated_at`)
    .run(sessionId, userId, householdId, membership.session_epoch, now);
  return resolvePrincipal(db, { userId, householdId, sessionEpoch: membership.session_epoch });
}

/** Bind one verified Better Auth session to a single active membership and epoch. */
export function resolveSessionPrincipal(db, session, { now = new Date().toISOString() } = {}) {
  const { userId, sessionId } = identityFromSession(session);
  let selection = db.prepare(`SELECT household_id, session_epoch FROM session_household_selection WHERE session_id = ? AND user_id = ?`)
    .get(sessionId, userId);
  if (!selection) {
    const memberships = db.prepare(`SELECT household_id, session_epoch FROM household_memberships WHERE user_id = ? AND status = 'active' ORDER BY household_id`)
      .all(userId);
    if (memberships.length === 0) throw new NotFoundError();
    if (memberships.length !== 1) throw new HouseholdSelectionRequired();
    const [membership] = memberships;
    db.prepare(`INSERT INTO session_household_selection (session_id, user_id, household_id, session_epoch, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO NOTHING`).run(sessionId, userId, membership.household_id, membership.session_epoch, now);
    selection = db.prepare(`SELECT household_id, session_epoch FROM session_household_selection WHERE session_id = ? AND user_id = ?`)
      .get(sessionId, userId);
  }
  if (!selection) throw new UnauthorizedError();
  return resolvePrincipal(db, {
    userId,
    householdId: selection.household_id,
    sessionEpoch: selection.session_epoch,
  });
}

/** Switch only among memberships for the identity in the verified session. */
export function selectSessionHousehold(db, session, householdId, { now = new Date().toISOString() } = {}) {
  const { userId, sessionId } = identityFromSession(session);
  const existing = db.prepare(`SELECT household_id, session_epoch FROM session_household_selection WHERE session_id = ? AND user_id = ?`)
    .get(sessionId, userId);
  if (existing) resolvePrincipal(db, { userId, householdId: existing.household_id, sessionEpoch: existing.session_epoch });
  return bindSessionHousehold(db, session, householdId, { now });
}

export function listSessionHouseholds(db, session) {
  const { userId, sessionId } = identityFromSession(session);
  const selected = db.prepare(`SELECT household_id FROM session_household_selection WHERE session_id = ? AND user_id = ?`)
    .get(sessionId, userId)?.household_id ?? null;
  const households = db.prepare(`
    SELECT h.household_id AS householdId, h.display_name AS displayName, m.role
    FROM household_memberships m JOIN households h ON h.household_id = m.household_id
    WHERE m.user_id = ? AND m.status = 'active' ORDER BY h.display_name COLLATE NOCASE, h.household_id
  `).all(userId);
  return { selectedHouseholdId: selected, households };
}

export async function getVerifiedAuthSession(auth, request) {
  if (!auth?.api?.getSession || !(request instanceof Request)) throw new TypeError('Auth instance and request are required');
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user?.id || !session?.session?.id) throw new UnauthorizedError();
  return session;
}

