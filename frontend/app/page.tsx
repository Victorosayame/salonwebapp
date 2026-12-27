import Link from "next/link";

export default function Home() {
  return (
    <main className="public-home">
      <p className="eyebrow">Salon platform</p>
      <h1>Salon operations</h1>
      <p>Sign in to manage your salon account and security settings.</p>
      <Link className="button" href="/login">
        Staff sign in
      </Link>
    </main>
  );
}
