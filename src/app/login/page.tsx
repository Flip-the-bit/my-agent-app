"use client";

import { useState, useEffect } from "react";
import { authClient } from "@/lib/auth/client";
import { Loader2, Lock, Mail, User, AlertCircle, ArrowRight } from "lucide-react";

export default function LoginPage() {
  const { data: session, isPending } = authClient.useSession();
  const [tab, setTab] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isPending && session?.user) {
      window.location.replace("/dashboard");
    }
  }, [session, isPending]);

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
        const { error: err } = await authClient.signIn.email({ email, password });
        if (err) {
          setError(err.message || "Failed to sign in");
          setLoading(false);
          return;
        }
      } else {
        const finalName = name.trim() || email.split("@")[0] || "User";
        const { error: err } = await authClient.signUp.email({ email, password, name: finalName });
        if (err) {
          setError(err.message || "Failed to sign up");
          setLoading(false);
          return;
        }
      }
      window.location.replace("/dashboard");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "An unexpected error occurred";
      setError(message);
      setLoading(false);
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
          <div className="flex items-center gap-3 rounded-xl bg-rose-500/10 p-4 border border-rose-500/20 text-rose-400 text-sm">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span>{error}</span>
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
            <label className="block text-xs font-medium uppercase tracking-wider text-slate-400 mb-2">Password</label>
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
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3.5 px-4 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500 focus&outline-none focus:ring-2 focus:ring-indigo-500 focus&ring-offset-2 focus:ring-offset-slate-900 disabled:opacity-50 transition-all"
          >
            {loading ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <>
                <span>{tab === "signin" ? "Sign In" : "Create Account"}</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
