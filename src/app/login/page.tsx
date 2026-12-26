"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { authClient } from "@/lib/auth/client";
import { Loader2, Lock, Mail, User, AlertCircle, ArrowRight } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const [tab, setTab] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string>("");
  const [otpCode, setOtpCode] = useState<string>("");
  const [otpLoading, setOtpLoading] = useState<boolean>(false);
  const [isChangingEmail, setIsChangingEmail] = useState(false);
  const [tempVerificationEmail, setTempVerificationEmail] = useState("");

  useEffect(() => {
    if (!isPending && session?.user && session?.user?.emailVerified === true && !pendingVerificationEmail) {
      router.push("/dashboard");
    }
  }, [session, isPending, pendingVerificationEmail, router]);

  const handleEmailChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setEmail(val);
    if (!name && val.includes("@")) {
      const prefix = val.split("@")[0];
      if (prefix) setName(prefix);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
        if (tab === "signin") {
          const res = await authClient.signIn.email({ email, password });
          if (res.error) {
            const errStatus = res.error.status;
            const errCode = res.error.code;
            const errMsg = res.error.message || "";
            if (
              errStatus === 403 ||
              String(errCode || errMsg).toLowerCase().includes("verif")
            ) {
              setPendingVerificationEmail(email.trim());
              setTempVerificationEmail(email.trim());
              setIsChangingEmail(false);
              setOtpCode("");
              setError("A fresh 6-digit code has been sent to your email.");
              await authClient.emailOtp.sendVerificationOtp({ email: email.trim(), type: "email-verification" });
              setLoading(false);
              return;
            }
            setError(errMsg || "Failed to sign in");
            setLoading(false);
            return;
          }
        } else {
          const cleanEmail = email.trim();
          try {
            const checkRes = await fetch("/api/auth/check-email", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email: cleanEmail }),
            });
            if (checkRes.ok) {
              const data = await checkRes.json();
              if (data.exists) {
                if (data.emailVerified) {
                  setError("This user is already signed up. Please sign in instead.");
                  setLoading(false);
                  return;
                } else {
                  await authClient.emailOtp.sendVerificationOtp({ email: cleanEmail, type: "email-verification" });
                  setPendingVerificationEmail(cleanEmail);
                  setTempVerificationEmail(cleanEmail);
                  setIsChangingEmail(false);
                  setOtpCode("");
                  setError("Account already created — we sent a new 6-digit verification code to your email.");
                  setLoading(false);
                  return;
                }
              }
            }
          } catch (checkErr) {
            console.error("Check email API error:", checkErr);
          }

          const finalName = name.trim() || cleanEmail.split("@")[0] || "User";
          const res = await authClient.signUp.email({ email: cleanEmail, password, name: finalName });
          if (res.error) {
            const errCode = res.error.code;
            const errStatus = res.error.status;
            const errMsg = res.error.message || "";
            if (
              errCode === "USER_ALREADY_EXISTS" ||
              errStatus === 422 ||
              errStatus === 409 ||
              errMsg.toLowerCase().includes("already")
            ) {
              setError("This user is already signed up. Please sign in instead.");
              setLoading(false);
              return;
            }
            setError(errMsg || "Could not create account. Please try again.");
            setLoading(false);
            return;
          }

          setPendingVerificationEmail(cleanEmail);
          setTempVerificationEmail(cleanEmail);
          setIsChangingEmail(false);
          setOtpCode("");
          setError("A fresh 6-digit code has been sent to your email.");
          setLoading(false);
          return;
        }
      window.location.replace("/dashboard");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "An unexpected error occurred";
      setError(message);
      setLoading(false);
    }
  };
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeEmail = isChangingEmail ? tempVerificationEmail : pendingVerificationEmail;
    if (!activeEmail) return;
    setOtpLoading(true);
    setError(null);
    try {
      const verifyRes = await authClient.emailOtp.verifyEmail({
        email: activeEmail.trim(),
        otp: otpCode.trim(),
      });
      if (verifyRes?.error) {
        setError(verifyRes.error.message || "Invalid code");
        setOtpLoading(false);
        return;
      }
      if (isChangingEmail) {
        setPendingVerificationEmail(activeEmail.trim());
      }
      router.push("/dashboard");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to verify code";
      setError(message);
      setOtpLoading(false);
    }
  };
  const handleOtpChange = (val: string) => {
    const cleaned = val.replace(/\D/g, "").slice(0, 6);
    setOtpCode(cleaned);
    if (cleaned.length === 6) {
      const activeEmail = isChangingEmail ? tempVerificationEmail : pendingVerificationEmail;
      if (activeEmail && !otpLoading) {
        (async () => {
          setOtpLoading(true);
          setError(null);
          try {
            const verifyRes = await authClient.emailOtp.verifyEmail({
              email: activeEmail.trim(),
              otp: cleaned,
            });
            if (verifyRes?.error) {
              setError(verifyRes.error.message || "Invalid code");
              setOtpLoading(false);
              return;
            }
            if (isChangingEmail) {
              setPendingVerificationEmail(activeEmail.trim());
            }
            router.push("/dashboard");
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : "Failed to verify code";
            setError(message);
            setOtpLoading(false);
          }
        })();
      }
    }
  };



  const handleResendOtp = async () => {
    const activeEmail = isChangingEmail ? tempVerificationEmail : pendingVerificationEmail;
    if (!activeEmail) return;
    setError(null);
    try {
      const errRes = await authClient.emailOtp.sendVerificationOtp({
        email: activeEmail.trim(),
        type: "email-verification",
      });
      if (errRes?.error) {
        setError(errRes.error.message || "Failed to resend verification code");
        return;
      }
      if (isChangingEmail) {
        setPendingVerificationEmail(activeEmail.trim());
        setIsChangingEmail(false);
      }
      setError("A fresh 6-digit code has been sent to your email.");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to resend verification code";
      setError(message);
    }
  };



  if (isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-12">
      <div className="w-full max-w-md space-y-8 rounded-2xl bg-slate-900 p-8 shadow-2xl border border-slate-800">
        {(tab === "signup" || pendingVerificationEmail) && (
          <div className="flex items-center justify-between pb-2 border-b border-slate-800 text-xs">
            <div className={`flex items-center gap-2 ${pendingVerificationEmail ? "text-slate-400" : "text-indigo-400 font-semibold"}`}>
              <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${pendingVerificationEmail ? "bg-emerald-500/20 text-emerald-400 font-bold" : "bg-indigo-600 text-white"}`}>
                {pendingVerificationEmail ? "✓" : "1"}
              </span>
              <span>Account Details</span>
            </div>
            <div className="h-px w-8 bg-slate-800" />
            <div className={`flex items-center gap-2 ${pendingVerificationEmail ? "text-indigo-400 font-semibold" : "text-slate-500"}`}>
              <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${pendingVerificationEmail ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-400"}`}>
                2
              </span>
              <span>Verify Code</span>
            </div>
          </div>
        )}

        {pendingVerificationEmail ? (
          <div className="space-y-6">
            <div className="text-center">
              <h2 className="text-2xl font-bold tracking-tight text-white">
                Check your inbox
              </h2>
              <p className="mt-2 text-sm text-slate-400">
                Enter the 6-digit code sent to <strong className="text-white">{pendingVerificationEmail}</strong> (check your spam folder if needed).
              </p>
            </div>

            {error && (
              <div className={`flex items-center gap-3 rounded-xl p-4 border text-sm ${
                error.includes("fresh 6-digit code") || error.includes("successfully")
                  ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" 
                  : "bg-rose-500/10 border-rose-500/20 text-rose-400"
              }`}>
                <AlertCircle className="h-5 w-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form className="space-y-5" onSubmit={handleVerifyOtp}>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Email Address
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (!isChangingEmail) {
                        setTempVerificationEmail(pendingVerificationEmail);
                      }
                      setIsChangingEmail(!isChangingEmail);
                    }}
                    className="text-xs text-indigo-400 hover:text-indigo-300 font-medium transition-colors"
                  >
                    {isChangingEmail ? "Cancel" : "Change email"}
                  </button>
                </div>
                {isChangingEmail ? (
                  <input
                    type="email"
                    required
                    value={tempVerificationEmail}
                    onChange={(e) => setTempVerificationEmail(e.target.value)}
                    className="w-full rounded-xl bg-slate-950 border border-slate-800 py-3 px-4 text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-sm"
                  />
                ) : (
                  <input
                    type="email"
                    readOnly
                    value={pendingVerificationEmail}
                    className="w-full rounded-xl bg-slate-950/60 border border-slate-800/80 py-3 px-4 text-slate-300 cursor-not-allowed text-sm"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-slate-400 mb-2">
                  Verification Code
                </label>
                <input
                  type="text"
                  maxLength={6}
                  inputMode="numeric"
                  placeholder="000000"
                  required
                  autoFocus
                  value={otpCode}
                  onChange={(e) => handleOtpChange(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-800 py-3 text-center font-mono text-2xl tracking-[0.4em] text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <button
                type="submit"
                disabled={otpLoading || otpCode.length < 6}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3.5 px-4 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:ring-offset-slate-900 disabled:opacity-50 transition-all"
              >
                {otpLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <>
                    <span>Verify & Open Dashboard</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>

              <div className="flex items-center justify-between pt-2 text-sm">
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={otpLoading}
                  className="text-indigo-400 hover:text-indigo-300 font-medium transition-colors"
                >
                  Resend Code
                </button>
                <button
                  type="button"
                  onClick={() => { setPendingVerificationEmail(""); setIsChangingEmail(false); }}
                  className="text-slate-400 hover:text-slate-300 transition-colors"
                >
                  ← Change email / Back
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="text-center">
          <h2 className="text-3xl font-bold tracking-tight text-white">
            {tab === "signin" ? "Welcome back" : "Create an account"}
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            {tab === "signin"
              ? "Sign in to access your AI chat assistant"
              : "Get started with 20 free requests per day"}
          </p>
        </div>

        <div className="flex rounded-xl bg-slate-950 p-1 border border-slate-800">
          <button
            type="button"
            onClick={() => { setTab("signin"); setError(null); }}
            className={`flex-1 rounded-lg py-2.5 text-sm font-medium transition-all ${
              tab === "signin" ? "bg-indigo-600 text-white shadow-lg" : "text-slate-400 hover:text-white"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { setTab("signup"); setError(null); }}
            className={`flex-1 rounded-lg py-2.5 text-sm font-medium transition-all ${
              tab === "signup" ? "bg-indigo-600 text-white shadow-lg" : "text-slate-400 hover:text-white"
            }`}
          >
            Sign Up
          </button>
        </div>


        {error && (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-rose-500/10 p-4 border border-rose-500/20 text-rose-400 text-sm">
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <span>{error}</span>
            </div>
            {error.includes("already signed up") && (
              <button
                type="button"
                onClick={() => {
                  setTab("signin");
                  setError(null);
                }}
                className="shrink-0 font-medium underline text-rose-300 hover:text-white transition-colors"
              >
                Switch to Sign In →
              </button>
            )}
          </div>
        )}

        <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
          {tab === "signup" && (
            <div>
              <label className="block text-xs font-medium uppercase tracking-wider text-slate-400 mb-2">Name</label>
              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
                  <User className="h-5 w-5" />
                </div>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your Name"
                  className="w-full rounded-xl bg-slate-950 border border-slate-800 py-3 pl-10 pr-4 text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus&ring=1 focus:ring-indigo-500 text-sm"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-slate-400 mb-2">Email Address</label>
            <div className="relative">
              <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
                <Mail className="h-5 w-5" />
              </div>
              <input
                type="email"
                required
                value={email}
                onChange={handleEmailChange}
                placeholder="you@example.com"
                className="w-full max-w-md rounded-xl bg-slate-950 border border-slate-800 py-3 pl-10 pr-4 text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus&ring-indigo-500 text-sm"
              />
            </div>
          </div>


          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-medium uppercase tracking-wider text-slate-400">Password</label>
              {tab === "signin" && (
                <Link href="/forgot-password" className="text-xs text-zinc-400 hover:text-white underline">Forgot password?</Link>
              )}
            </div>
            <div className="relative">
              <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
                <Lock className="h-5 w-5" />
              </div>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="•••••••"
                className="w-full rounded-xl bg-slate-950 border border-slate-800 py-3 pl-10 pr-4 text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none focus&ring=1 focus:ring-indigo-500 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3.5 px-4 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:ring-offset-slate-900 disabled:opacity-50 transition-all"
          >
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <>
                <span>{tab === "signin" ? "Sign In" : "Send Verification Code →"}</span>
                {tab === "signin" && <ArrowRight className="h-4 w-4" />}
              </>
            )}
          </button>

            {tab === "signup" && (
              <p className="text-xs text-zinc-400 text-center mt-2">
                We will email a 6-digit code to verify your address before activating your account.
              </p>
            )}
        </form>
          </div>
        )}
      </div>
    </div>
  );
}
