'use client';

import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth/client";
import { LogOut, Loader2 } from "lucide-react";

export default function DashboardPage() {
  const { data: session, isPending, error } = authClient.useSession();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isPending && (!session?.user || error)) {
      window.location.replace("/login");
    }
  }, [session, isPending, error]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (isPending) {
        window.location.replace("/login");
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [isPending]);

  if (isPending) {
    return (
      <div className="flex h-screen bg-slate-950 text-slate-100 items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
          <p className="text-sm text-slate-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (!session?.user || error) {
    return null;
  }

  const handleSignOut = async () => {
    try {
      setLoading(true);
      await authClient.signOut();
    } catch (e) {
      console.error("Sign out error", e);
    } finally {
      window.location.replace("/login");
    }
  };

  const user = session.user;

  return (
    <div className="flex h-screen bg-slate-950 text-slate-100 items-center justify-center p-6">
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400 text-2xl mx-auto">
          ⚡
        </div>
        <div>
          <h1 className="text-xl font-bold text-white">Welcome, {user.name || user.email.split("@")[0]}!</h1>
          <p className="text-slate-400 text-sm mt-1">{user.email}</p>
        </div>
        <button
          onClick={handleSignOut}
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 py-3 bg-red-600/20 hover:bg-red-600/30 border border-red-500/30 text-red-300 font-medium rounded-lg transition-colors text-sm"
        >
          <LogOut className="w-4 h-4" />
          {loading ? "Signing Out..." : "Sign Out"}
        </button>
      </div>
    </div>
  );
}



