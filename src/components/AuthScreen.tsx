import { useState } from 'react';
import type { FormEvent } from 'react';
import { motion } from 'motion/react';
import { Lock, ShieldCheck } from 'lucide-react';
import { BrandLogo } from './BrandLogo.tsx';
import {
  sendFirebasePasswordReset,
  signInWithGoogle,
} from '../lib/firebase.ts';
import { api, setAuthToken } from '../services/api.ts';
import { syncFirebaseUserProfile } from '../services/firestoreSync.ts';
import type { UserAccount } from '../types.ts';

interface AuthScreenProps {
  bootstrapped: boolean;
  envPasscodeConfigured: boolean;
  standaloneFirebase?: boolean;
  onAuthenticated: (user: UserAccount) => void;
}

export function AuthScreen({
  bootstrapped,
  envPasscodeConfigured,
  standaloneFirebase = false,
  onAuthenticated,
}: AuthScreenProps) {
  const [matricula, setMatricula] = useState('');
  const [name, setName] = useState('Administrador Operacional');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResetNotice(null);
    setLoading(true);
    try {
      const res = bootstrapped
        ? await api.login({ matricula, password })
        : await api.bootstrapAdmin({ matricula, name, email: email || undefined, password, passcode });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleLogin() {
    setError(null);
    setResetNotice(null);
    setGoogleLoading(true);
    try {
      const fbAuth = await signInWithGoogle();
      const res = await api.firebaseLogin(fbAuth.idToken);
      setAuthToken(res.token);
      syncFirebaseUserProfile(res.user).catch(() => undefined);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao entrar com Google.');
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleForgotPassword() {
    setError(null);
    setResetNotice(null);
    const targetEmail = matricula.trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      setError('Informe o seu e-mail cadastrado acima para receber o link de redefinição de senha.');
      return;
    }
    try {
      await sendFirebasePasswordReset(targetEmail);
      setResetNotice('E-mail de redefinição de senha enviado. Verifique sua caixa de entrada.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar o e-mail de redefinição.');
    }
  }

  const googleButton = (
    <button
      type="button"
      disabled={loading || googleLoading}
      onClick={handleGoogleLogin}
      className={
        standaloneFirebase
          ? 'w-full px-4 py-3 text-sm font-semibold text-white bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] hover:from-[#2563EB] hover:to-[#22D3EE] rounded-xl shadow-lg shadow-blue-950/50 flex items-center justify-center gap-2.5 transition-all cursor-pointer disabled:opacity-50'
          : 'w-full px-4 py-2.5 text-xs font-semibold text-slate-100 bg-[#08132B] hover:bg-blue-500/15 border border-blue-500/30 rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50'
      }
    >
      <span className="h-5 w-5 rounded-full bg-white text-[#1D4ED8] font-extrabold text-[11px] flex items-center justify-center shrink-0">
        G
      </span>
      {googleLoading ? 'Conectando ao Google...' : 'Entrar com Google'}
    </button>
  );

  return (
    <div className="min-h-screen app-workspace-canvas relative flex flex-col justify-center items-center px-4 py-8 overflow-hidden">
      <div
        className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 h-80 w-[680px] rounded-full bg-blue-600/15 blur-3xl"
        aria-hidden="true"
      />

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full max-w-md"
      >
        <div className="flex items-center gap-3.5 mb-5 text-white">
          <BrandLogo size="lg" />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">
              Puxada Pau Brasil Guarabira
            </h1>
            <p className="text-xs text-cyan-300/90">
              Inteligência Logística e Desempenho da Frota
            </p>
          </div>
        </div>

        <div className="rounded-2xl surface-card p-6 sm:p-7">
          <div className="flex items-center gap-2.5 mb-1.5">
            {bootstrapped ? (
              <Lock className="h-4 w-4 text-cyan-400 shrink-0" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-cyan-400 shrink-0" />
            )}
            <h2 className="text-lg font-bold text-white">
              {bootstrapped ? 'Acesso à Plataforma' : 'Configuração Inicial do Administrador'}
            </h2>
          </div>

          <p className="text-sm text-slate-300 mb-5 leading-relaxed">
            {standaloneFirebase
              ? 'Entre com sua conta Google autorizada ou informe seu E-mail / Matrícula e Senha cadastrados.'
              : bootstrapped
              ? 'Informe sua Matrícula e Senha para acessar o painel ou o aplicativo.'
              : 'Defina a Matrícula e a senha do administrador principal para inicializar a plataforma.'}
          </p>

          {resetNotice && (
            <div
              role="status"
              className="mb-4 rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-3.5 py-2.5 text-sm text-emerald-200"
            >
              {resetNotice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2.5 text-sm text-rose-200"
            >
              {error}
            </div>
          )}

          {bootstrapped && standaloneFirebase && (
            <div className="mb-4 space-y-3.5">
              {googleButton}

              <div className="flex items-center gap-3">
                <span className="h-px flex-1 bg-blue-500/20" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  ou E-mail / Matrícula
                </span>
                <span className="h-px flex-1 bg-blue-500/20" />
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {!bootstrapped && (
              <>
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-semibold text-slate-200 mb-1.5">
                    Nome completo do administrador *
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: João Silva"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="auth-email-opt" className="block text-xs font-semibold text-slate-200 mb-1.5">
                    E-mail (opcional)
                  </label>
                  <input
                    id="auth-email-opt"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@empresa.com.br (opcional)"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-matricula" className="block text-xs font-semibold text-slate-200 mb-1.5">
                {standaloneFirebase ? 'E-mail ou Matrícula *' : 'Matrícula *'}
              </label>
              <input
                id="auth-matricula"
                type="text"
                required
                value={matricula}
                onChange={(e) => {
                  const val = e.target.value;
                  setMatricula(val.includes('@') ? val : val.toUpperCase());
                }}
                placeholder={standaloneFirebase ? 'Ex.: nome@empresa.com.br ou G1073' : 'Ex.: ADM01 ou 9013'}
                autoComplete="username"
                className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3.5 py-2.5 text-sm font-mono text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-200 mb-1.5">
                Senha * {bootstrapped ? '' : '(mín. 6 caracteres)'}
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={bootstrapped ? 'current-password' : 'new-password'}
                className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            {!bootstrapped && envPasscodeConfigured && (
              <div>
                <label htmlFor="auth-passcode" className="block text-xs font-semibold text-slate-200 mb-1.5">
                  Código de autorização do servidor
                </label>
                <input
                  id="auth-passcode"
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Informe o código ADMIN_PASSCODE"
                  className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading || googleLoading}
              className={
                standaloneFirebase
                  ? 'w-full mt-1 px-4 py-2.5 text-xs font-semibold text-slate-100 bg-[#08132B] hover:bg-blue-500/15 border border-blue-500/30 disabled:opacity-50 rounded-xl transition-colors cursor-pointer'
                  : 'w-full mt-1 px-4 py-3 text-sm font-semibold text-white bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] hover:from-[#2563EB] hover:to-[#22D3EE] disabled:opacity-50 rounded-xl shadow-lg shadow-blue-950/50 transition-all cursor-pointer'
              }
            >
              {loading
                ? 'Processando...'
                : bootstrapped
                ? 'Entrar com E-mail ou Matrícula'
                : 'Criar Administrador e Acessar'}
            </button>
          </form>

          {bootstrapped && (
            <div className="mt-4 pt-3.5 border-t border-blue-500/15 space-y-3">
              {!standaloneFirebase && googleButton}
              {standaloneFirebase && (
                <button
                  type="button"
                  disabled={loading || googleLoading}
                  onClick={handleForgotPassword}
                  className="w-full text-center text-xs text-cyan-300/90 hover:text-cyan-200 underline-offset-2 hover:underline cursor-pointer"
                >
                  Esqueci minha senha
                </button>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
