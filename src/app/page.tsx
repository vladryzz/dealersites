import { currentDealer } from "@/dealers";

// Placeholder. The real home page comes in Task 4.
export default async function Home() {
  const dealer = await currentDealer();
  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <h1 className="text-3xl font-semibold">{dealer.name}</h1>
    </main>
  );
}
