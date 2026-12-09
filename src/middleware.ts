import { NextResponse, type NextRequest } from "next/server";
import { createAuthClient } from "@neon/auth";

const neonAuth = createAuthClient(process.env.NEON_AUTH_BASE_URL || "");

export async function middleware(request: NextRequest) {
  const sessionCookie = request.cookies.get("better-auth.session_token") || request.cookies.get("__Secure-better-auth.session_token");
  if (!sessionCookie) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};

