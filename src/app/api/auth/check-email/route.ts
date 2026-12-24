import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";

export async function POST(request: Request) {
  try {
    const { email } = await request.json();
    if (!email || typeof email !== "string") {
      return NextResponse.json({ exists: false, emailVerified: false }, { status: 400 });
    }

    const cleanEmail = email.trim();
    const sql = neon(process.env.DATABASE_URL!);

    const rows = await sql`
      SELECT id, "emailVerified" 
      FROM neon_auth."user" 
      WHERE LOWER(email) = LOWER(${cleanEmail}) 
      LIMIT 1
    `;

    if (rows && rows.length > 0) {
      const user = rows[0];
      return NextResponse.json({
        exists: true,
        emailVerified: Boolean(user.emailVerified),
      });
    }

    return NextResponse.json({ exists: false, emailVerified: false });
  } catch (err) {
    console.error("Check email error:", err);
    return NextResponse.json({ exists: false, emailVerified: false }, { status: 500 });
  }
}
