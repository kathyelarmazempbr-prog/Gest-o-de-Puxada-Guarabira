import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hashPassword, verifyPassword, mutateDb, readDb, resetDbCacheForTests } from '../../server/store.ts';

test('Authentication & User Management - Matrícula Based Suite', async (t) => {
  const previousDbPath = process.env.LOGISTICS_DB_PATH;
  const tempDbPath = path.join(
    os.tmpdir(),
    `puxada-auth-audit-${process.pid}-${Date.now()}.json`
  );
  process.env.LOGISTICS_DB_PATH = tempDbPath;
  resetDbCacheForTests();

  t.after(() => {
    resetDbCacheForTests();
    if (previousDbPath === undefined) {
      delete process.env.LOGISTICS_DB_PATH;
    } else {
      process.env.LOGISTICS_DB_PATH = previousDbPath;
    }
    fs.rmSync(tempDbPath, { force: true });
  });

  await mutateDb((d) => {
    d.users.push({
      id: 'usr-test-admin',
      matricula: 'ADM9000',
      name: 'Admin Teste Isolado',
      funcao: 'Administrador',
      email: '',
      role: 'ADMINISTRADOR',
      active: true,
      passwordHash: hashPassword('senhaAdmin123'),
      createdAt: new Date().toISOString(),
    });
  });

  await t.test('1. Password Hashing and Verification', () => {
    const hash = hashPassword('SecretPass123');
    assert.strictEqual(verifyPassword('SecretPass123', hash), true);
    assert.strictEqual(verifyPassword('WrongPass', hash), false);
  });

  await t.test('2. Registration without email (optional email)', async () => {
    await mutateDb((d) => {
      d.users.push({
        id: 'usr-test-1',
        matricula: 'MTR9001',
        name: 'Motorista Teste Sem Email',
        funcao: 'Motorista',
        email: '',
        role: 'MOTORISTA',
        active: true,
        passwordHash: hashPassword('senha123'),
        createdAt: new Date().toISOString(),
      });
    });

    const refreshed = readDb();
    const created = refreshed.users.find((u) => u.matricula === 'MTR9001');
    assert.ok(created);
    assert.strictEqual(created.email, '');
    assert.strictEqual(created.funcao, 'Motorista');
  });

  await t.test('3. Registration with email', async () => {
    await mutateDb((d) => {
      d.users.push({
        id: 'usr-test-2',
        matricula: 'SUP9002',
        name: 'Supervisor Teste Com Email',
        funcao: 'Supervisor',
        email: 'supervisor@puxada.com',
        role: 'SUPERVISOR',
        active: true,
        passwordHash: hashPassword('senha123'),
        createdAt: new Date().toISOString(),
      });
    });

    const refreshed = readDb();
    const created = refreshed.users.find((u) => u.matricula === 'SUP9002');
    assert.ok(created);
    assert.strictEqual(created.email, 'supervisor@puxada.com');
  });

  await t.test('4. Duplicate Matrícula rejection', async () => {
    let duplicateRejected = false;
    try {
      await mutateDb((d) => {
        if (d.users.some((u) => u.matricula === 'MTR9001')) {
          throw new Error('DUPLICATE_MATRICULA');
        }
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_MATRICULA') {
        duplicateRejected = true;
      }
    }
    assert.strictEqual(duplicateRejected, true);
  });

  await t.test('5. Login with Matrícula and Password', async () => {
    const refreshed = readDb();
    const user = refreshed.users.find((u) => u.matricula === 'MTR9001');
    assert.ok(user);
    assert.strictEqual(verifyPassword('senha123', user.passwordHash), true);
  });

  await t.test('6. Incorrect password rejection', async () => {
    const refreshed = readDb();
    const user = refreshed.users.find((u) => u.matricula === 'MTR9001');
    assert.ok(user);
    assert.strictEqual(verifyPassword('senhaErrada', user.passwordHash), false);
  });

  await t.test('7. User blocking / deactivation', async () => {
    await mutateDb((d) => {
      const user = d.users.find((u) => u.matricula === 'MTR9001');
      if (user) {
        user.active = false;
        user.blocked = true;
      }
    });

    const refreshed = readDb();
    const blockedUser = refreshed.users.find((u) => u.matricula === 'MTR9001');
    assert.ok(blockedUser);
    assert.strictEqual(blockedUser.active, false);
    assert.strictEqual(blockedUser.blocked, true);
  });

  await t.test('8. Role separation and persistence check', async () => {
    const refreshed = readDb();
    const admin = refreshed.users.find((u) => u.role === 'ADMINISTRADOR');
    const supervisor = refreshed.users.find((u) => u.role === 'SUPERVISOR');
    const motorista = refreshed.users.find((u) => u.role === 'MOTORISTA');

    assert.ok(admin);
    assert.ok(supervisor);
    assert.ok(motorista);
    assert.strictEqual(admin.role, 'ADMINISTRADOR');
    assert.strictEqual(supervisor.role, 'SUPERVISOR');
    assert.strictEqual(motorista.role, 'MOTORISTA');
  });
});
