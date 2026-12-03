import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMatricula, resolveMatriculaLoginEmail } from './matriculaAuth.ts';

test('normalizeMatricula converts to uppercase and strips invalid characters', () => {
  assert.equal(normalizeMatricula('  g1073 '), 'G1073');
  assert.equal(normalizeMatricula('9013-adm'), '9013-ADM');
  assert.equal(normalizeMatricula('G 10/73!'), 'G1073');
});

test('resolveMatriculaLoginEmail converts valid matricula to internal credential identifier', () => {
  assert.equal(resolveMatriculaLoginEmail('G1073'), 'g1073@acesso.paubrasil.local');
  assert.equal(resolveMatriculaLoginEmail(' 9013 '), '9013@acesso.paubrasil.local');
});

test('resolveMatriculaLoginEmail rejects email addresses and empty values', () => {
  assert.throws(
    () => resolveMatriculaLoginEmail('usuario@empresa.com'),
    /login por e-mail desativado/i
  );
  assert.throws(() => resolveMatriculaLoginEmail('   '), /Informe sua Matrícula/i);
  assert.throws(() => resolveMatriculaLoginEmail('!!!'), /Matrícula inválida/i);
});
