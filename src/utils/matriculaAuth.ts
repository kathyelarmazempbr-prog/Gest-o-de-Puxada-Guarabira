export function normalizeMatricula(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '')
    .slice(0, 40);
}

export function resolveMatriculaLoginEmail(matricula: string): string {
  const trimmed = matricula.trim();
  if (!trimmed) {
    throw new Error('Informe sua Matrícula cadastrada.');
  }
  if (trimmed.includes('@')) {
    throw new Error('Informe apenas a Matrícula e a Senha (login por e-mail desativado).');
  }
  const cleanMatricula = trimmed.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (!cleanMatricula) {
    throw new Error('Matrícula inválida. Use letras ou números (ex.: G1073 ou 9013).');
  }
  return `${cleanMatricula}@acesso.paubrasil.local`;
}
