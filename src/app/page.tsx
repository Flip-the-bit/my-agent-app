"use client";

import { useEffect } from 'react';
import { authClient } from '@/lib/auth/client';
import { Loader2 } from 'lucide-react';

export default function Page() {
  const { data: session, isPending } = authClient.useSession();
  
  useEffect(() => {
    if (!isPending) {
      if (session?.user) {
        window.location.replace('/dashboard');
      } else {
        window.location.replace('/login');
      }
    }
  }, [session, isPending]);
                
    return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950">
      <div className="flex flex-col items-center gap-4">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
        <p className="text-sm text-slate-400">Loading your session...</p>
      </div>
    </div>
  );
}
