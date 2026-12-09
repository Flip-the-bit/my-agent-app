import { NextResponse, type NextRequest } from "next/server";
import { createAuthClient } from "@neon/auth";

const neonAuth = createAuthClient(process.env.NEON_AUTH_BASE_URL || "");

export async function middleware(request: NextRequest) {
  const sessionToken = request.cookies.get("better-auth.session_token") || request.cookies.get("__Secure-better-auth.session_token");
  if (!sessionToken) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const session = await neonAuth.getSession({
    fetchOptions: {
      headers: request.headers,
    },
  });

  const sessionData = session?.data;
  if (!sessionData || !sessionData.user) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/dashboard"],
};




