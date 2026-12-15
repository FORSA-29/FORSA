import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck } from 'lucide-react';

import { ForsaMark } from '../components/ForsaMark';
import { loginAdmin, restoreAdminSession } from '../services/adminAuth';

/**
 * Connexion administrateur — même design que la page login FORSA
 * (fond dégradé doux, carte « verre » translucide, champs 56px),
 * pour rester identique sur les branches mse4 et devops.
 */
export const AdminLoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void restoreAdminSession().then((session) => {
      if (!cancelled && session) {
        navigate('/admin', { replace: true });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [navigate]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await loginAdmin(email.trim(), password);
      navigate('/admin', { replace: true });
    } catch (err: any) {
      setError(err?.message || 'Connexion administrateur impossible.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-gradient-to-b from-[#dce1d0] from-[10.156%] via-[#f3e7c6] via-[66.797%] to-[#787b72] to-[106.64%] flex flex-col items-center justify-center min-h-screen pb-[54px] sm:pb-[66px] pt-[84px] sm:pt-[96px] px-[16px] sm:px-[64px] relative size-full font-poppins selection:bg-[#17664e] selection:text-white overflow-x-hidden">
      {/* En-tête identique au login FORSA */}
      <header className="absolute flex h-[32px] items-center justify-between left-[20px] sm:left-[64px] top-[24px] sm:top-[32px] right-[20px] sm:right-[64px] overflow-clip">
        <Link
          to="/"
          className="font-extrabold text-[#0b2c25] text-[20px] sm:text-[24px] tracking-tight hover:opacity-90 transition"
        >
          <ForsaMark className="text-[20px] sm:text-[24px]" />
        </Link>
        <span className="hidden sm:inline font-medium text-[14px] text-[rgba(11,44,37,0.85)]">
          Donnez une autre vie à vos invendus
        </span>
      </header>

      {/* Carte verre — mêmes classes que le login FORSA */}
      <main className="backdrop-blur-[20px] bg-[rgba(255,255,255,0.34)] border-[1.2px] border-[rgba(255,255,255,0.7)] border-solid rounded-[32px] p-[24px] sm:p-[48px] shadow-[0px_16px_40px_0px_rgba(0,0,0,0.1)] flex flex-col gap-[20px] sm:gap-[22px] my-auto max-w-[520px] w-full">
        <div className="flex items-start justify-center w-full">
          <span className="bg-[rgba(255,255,255,0.62)] border border-[rgba(11,44,37,0.2)] flex gap-[8px] items-center justify-center px-[14px] py-[8px] rounded-[24px]">
            <ShieldCheck className="size-[16px] text-[#17664e]" />
            <span className="font-medium text-[#0b2c25] text-[13px]">
              Espace administrateur
            </span>
            <span className="text-[13px] text-[rgba(11,44,37,0.4)]">·</span>
            <span className="font-medium text-[#17664e] text-[13px]">
              Modération
            </span>
          </span>
        </div>

        <div className="flex flex-col gap-[8px] items-center text-center w-full">
          <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]">
            Connexion administrateur
          </h1>
          <p className="font-normal text-[14px] sm:text-[15px] text-[rgba(11,44,37,0.65)] leading-relaxed">
            Panneau de modération FORSA — accès réservé au rôle ADMIN
          </p>
        </div>

        {error && (
          <div
            className="bg-[rgba(253,236,234,0.9)] border border-[#b22222]/30 rounded-[14px] p-3.5 text-[13px] text-[#b22222] w-full text-left"
            role="alert"
          >
            <p>{error}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4 w-full">
          <div className="flex flex-col gap-[6px] w-full text-left">
            <label htmlFor="admin-email" className="text-[13px] font-medium text-[#0b2c25]">
              Adresse e-mail <span className="text-[#b3261e]">*</span>
            </label>
            <div className="bg-[rgba(255,255,255,0.62)] focus-within:bg-[rgba(255,255,255,0.85)] border-[1.2px] border-[rgba(255,255,255,0.9)] focus-within:border-[#17664e] flex gap-[12px] h-[56px] items-center px-[18px] py-[16px] rounded-[14px] w-full transition shadow-xs">
              <Mail className="size-5 text-[#0b2c25]/40 shrink-0" />
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="username"
                placeholder="admin@forsa.dz"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="flex-1 min-w-0 bg-transparent border-none outline-none text-[#0b2c25] text-[15px] placeholder:text-[rgba(11,44,37,0.5)]"
              />
            </div>
          </div>

          <div className="flex flex-col gap-[6px] w-full text-left">
            <label htmlFor="admin-password" className="text-[13px] font-medium text-[#0b2c25]">
              Mot de passe <span className="text-[#b3261e]">*</span>
            </label>
            <div className="bg-[rgba(255,255,255,0.62)] focus-within:bg-[rgba(255,255,255,0.85)] border-[1.2px] border-[rgba(255,255,255,0.9)] focus-within:border-[#17664e] flex gap-[12px] h-[56px] items-center px-[18px] py-[16px] rounded-[14px] w-full transition shadow-xs">
              <Lock className="size-5 text-[#0b2c25]/40 shrink-0" />
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="flex-1 min-w-0 bg-transparent border-none outline-none text-[#0b2c25] text-[15px] placeholder:text-[rgba(11,44,37,0.5)]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="flex size-10 shrink-0 items-center justify-center -mr-2 rounded-full text-[#0b2c25]/50 hover:text-[#0b2c25] hover:bg-[#0b2c25]/5 transition cursor-pointer"
                title={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              >
                {showPassword ? (
                  <EyeOff className="size-[18px] shrink-0" />
                ) : (
                  <Eye className="size-[18px] shrink-0" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="bg-[#0b2c25] hover:bg-[#17664e] flex gap-[10px] h-[56px] items-center justify-center px-[24px] py-[16px] rounded-[16px] w-full text-white font-medium text-[16px] sm:text-[17px] transition shadow-sm cursor-pointer disabled:opacity-50"
          >
            <span>{submitting ? 'Connexion en cours...' : 'Se connecter'}</span>
            <ArrowRight className="size-5 text-white shrink-0" />
          </button>
        </form>

        <p className="text-center text-[12px] text-[rgba(11,44,37,0.55)]">
          Accès réservé aux comptes avec le rôle ADMIN. Les autres rôles sont refusés.
        </p>
      </main>
    </div>
  );
};

export default AdminLoginPage;
