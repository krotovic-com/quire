import { ADMIN_GROUP_ID, PERMISSIONS, type ManagedUser, type Permission, type UserGroup } from '@quire/shared';
import type { DB } from '../db/index.js';
import { badRequest, HttpError, notFound } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { hashPassword } from '../lib/password.js';
import { toUser, userAccess, type UserRow } from './users.js';

// ---------------- Users ----------------

export function listUsers(db: DB): ManagedUser[] {
  const rows = db.prepare(`SELECT u.*, (SELECT MAX(COALESCE(s.last_seen_at, s.created_at)) FROM sessions s WHERE s.user_id = u.id) AS last_seen
    FROM users u ORDER BY u.display_name COLLATE NOCASE`).all() as (UserRow & { last_seen: string | null })[];
  return rows.map((r) => ({ ...toUser(db, r), groupIds: userAccess(db, r.id).groupIds, createdAt: r.created_at, lastSeenAt: r.last_seen }));
}

export function managedUser(db: DB, id: string): ManagedUser {
  const u = listUsers(db).find((x) => x.id === id);
  if (!u) throw notFound('User not found');
  return u;
}

const adminCount = (db: DB) =>
  (db.prepare('SELECT COUNT(*) AS n FROM user_group_members WHERE group_id = ?').get(ADMIN_GROUP_ID) as { n: number }).n;

function assertAdminLeft(db: DB) {
  if (adminCount(db) === 0) throw badRequest('Quire needs at least one administrator.');
}

export function checkGroups(db: DB, ids: string[]) {
  const known = new Set((db.prepare('SELECT id FROM user_groups').all() as { id: string }[]).map((r) => r.id));
  if (ids.some((id) => !known.has(id))) throw badRequest('Unknown group.');
}

/** Replace the groups of one user. */
export function setUserGroups(db: DB, userId: string, groupIds: string[]) {
  checkGroups(db, groupIds);
  db.transaction(() => {
    db.prepare('DELETE FROM user_group_members WHERE user_id = ?').run(userId);
    const add = db.prepare('INSERT OR IGNORE INTO user_group_members (group_id, user_id) VALUES (?, ?)');
    for (const g of groupIds) add.run(g, userId);
    assertAdminLeft(db);
  })();
}

export async function updateUser(db: DB, id: string, patch: { displayName?: string; email?: string | null; groupIds?: string[]; password?: string }) {
  managedUser(db, id);
  if (patch.displayName !== undefined) {
    const name = patch.displayName.trim();
    if (!name || name.length > 80) throw badRequest('Name must be 1–80 characters.');
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, id);
  }
  if (patch.email !== undefined) {
    const email = patch.email?.trim() || null;
    if (email && !/^[^@\s]+@[^@\s]+$/.test(email)) throw badRequest('That email address does not look right.');
    if (email && db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(email, id)) throw new HttpError(409, 'That username or email is already taken.');
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, id);
  }
  if (patch.password !== undefined) {
    if (patch.password.length < 8) throw badRequest('Password must be at least 8 characters.');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(patch.password), id);
    // A reset password signs the person out everywhere.
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  if (patch.groupIds) setUserGroups(db, id, patch.groupIds);
  return managedUser(db, id);
}

/**
 * Delete an account with its reading data. Books they added stay; libraries left without an
 * owner pass to `actorId`, so nothing becomes unreachable.
 */
export function deleteUser(db: DB, actorId: string, id: string) {
  if (id === actorId) throw badRequest("You can't delete your own account here.");
  managedUser(db, id);
  db.transaction(() => {
    const orphaned = db.prepare(`SELECT library_id FROM library_members m WHERE m.user_id = ? AND m.role = 'owner'
      AND NOT EXISTS (SELECT 1 FROM library_members o WHERE o.library_id = m.library_id AND o.user_id != m.user_id AND o.role = 'owner')`).all(id) as { library_id: string }[];
    const own = db.prepare(`INSERT INTO library_members (library_id, user_id, role) VALUES (?, ?, 'owner') ON CONFLICT(library_id, user_id) DO UPDATE SET role = 'owner'`);
    for (const o of orphaned) own.run(o.library_id, actorId);
    db.prepare('UPDATE libraries SET created_by = ? WHERE created_by = ?').run(actorId, id);
    db.prepare('UPDATE books SET added_by = ? WHERE added_by = ?').run(actorId, id);
    db.prepare('UPDATE library_books SET added_by = ? WHERE added_by = ?').run(actorId, id);
    db.prepare('DELETE FROM library_invites WHERE created_by = ?').run(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    assertAdminLeft(db);
  })();
}

// ---------------- Groups ----------------

interface GroupRow { id: string; name: string; description: string; permissions: string; builtin: number; members: number }

const toGroup = (r: GroupRow): UserGroup => {
  const p = JSON.parse(r.permissions) as string[];
  return {
    id: r.id, name: r.name, description: r.description, builtin: !!r.builtin, memberCount: r.members,
    permissions: PERMISSIONS.filter((x) => p.includes('*') || p.includes(x)),
  };
};

export function listGroups(db: DB): UserGroup[] {
  const rows = db.prepare(`SELECT g.*, (SELECT COUNT(*) FROM user_group_members m WHERE m.group_id = g.id) AS members
    FROM user_groups g ORDER BY g.builtin DESC, g.name COLLATE NOCASE`).all() as GroupRow[];
  return rows.map(toGroup);
}

function getGroup(db: DB, id: string): UserGroup {
  const g = listGroups(db).find((x) => x.id === id);
  if (!g) throw notFound('Group not found');
  return g;
}

function cleanName(db: DB, name: string, exceptId: string | null) {
  const n = name.trim();
  if (!n || n.length > 60) throw badRequest('Group name must be 1–60 characters.');
  if (db.prepare('SELECT 1 FROM user_groups WHERE name = ? AND id != ?').get(n, exceptId ?? '')) throw new HttpError(409, 'A group with that name already exists.');
  return n;
}

export function createGroup(db: DB, input: { name: string; description?: string; permissions: Permission[] }): UserGroup {
  const id = newId();
  db.prepare('INSERT INTO user_groups (id, name, description, permissions) VALUES (?, ?, ?, ?)')
    .run(id, cleanName(db, input.name, null), input.description?.trim() ?? '', JSON.stringify([...new Set(input.permissions)]));
  return getGroup(db, id);
}

export function updateGroup(db: DB, id: string, patch: { name?: string; description?: string; permissions?: Permission[]; memberIds?: string[] }): UserGroup {
  const g = getGroup(db, id);
  db.transaction(() => {
    if (patch.name !== undefined) db.prepare('UPDATE user_groups SET name = ? WHERE id = ?').run(cleanName(db, patch.name, id), id);
    if (patch.description !== undefined) db.prepare('UPDATE user_groups SET description = ? WHERE id = ?').run(patch.description.trim(), id);
    if (patch.permissions !== undefined) {
      if (g.builtin) throw badRequest('The Admin group always has every permission.');
      db.prepare('UPDATE user_groups SET permissions = ? WHERE id = ?').run(JSON.stringify([...new Set(patch.permissions)]), id);
    }
    if (patch.memberIds !== undefined) {
      const known = new Set((db.prepare('SELECT id FROM users').all() as { id: string }[]).map((r) => r.id));
      if (patch.memberIds.some((u) => !known.has(u))) throw badRequest('Unknown user.');
      db.prepare('DELETE FROM user_group_members WHERE group_id = ?').run(id);
      const add = db.prepare('INSERT OR IGNORE INTO user_group_members (group_id, user_id) VALUES (?, ?)');
      for (const u of patch.memberIds) add.run(id, u);
      assertAdminLeft(db);
    }
  })();
  return getGroup(db, id);
}

export function deleteGroup(db: DB, id: string) {
  const g = getGroup(db, id);
  if (g.builtin) throw badRequest("The Admin group can't be deleted.");
  db.prepare('DELETE FROM user_groups WHERE id = ?').run(id);
}
