import { NextResponse } from "next/server";
import { sql, ensureTables } from "@/lib/db";
import { auth } from "@/lib/auth/server";

export async function GET() {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  if (!user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureTables();
  const currentUserId = user.id;

  const users = await sql`
    SELECT id, email, name 
    FROM neon_auth."user" 
    WHERE id != ${currentUserId} 
    ORDER BY email ASC
  `;

  return NextResponse.json({ users });
}
