import Link from "next/link";

export default function AccessDeniedPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-950 px-6 text-white">
      <div className="max-w-md space-y-4 text-center">
        <h1 className="text-3xl font-bold">Access denied</h1>
        <p className="text-gray-400">
          This private deployment is restricted to explicitly approved accounts.
        </p>
        <Link className="text-orange-400 hover:text-orange-300" href="/sign-out">
          Sign out
        </Link>
      </div>
    </main>
  );
}
