import net from "node:net";

/** Stands between the app and the database, and can make every open connection go dead without closing it. */
export async function startProxy(databaseUrl: string) {
  const target = new URL(databaseUrl);
  type Pair = { app: net.Socket; database: net.Socket; isSilent: boolean };
  const pairs = new Set<Pair>();
  let isDown = false;
  const server = net.createServer((app) => {
    const database = net.connect(Number(target.port || 5432), target.hostname);
    const pair: Pair = { app, database, isSilent: isDown };
    pairs.add(pair);
    app.on("data", (data) => void (pair.isSilent || database.write(data)));
    database.on("data", (data) => void (pair.isSilent || app.write(data)));
    const close = () => {
      pairs.delete(pair);
      app.destroy();
      database.destroy();
    };
    for (const socket of [app, database]) socket.on("close", close).on("error", close);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = new URL(databaseUrl);
  url.hostname = "127.0.0.1";
  url.port = String((server.address() as net.AddressInfo).port);
  return {
    url: url.toString(),
    open: () => [...pairs].filter(({ isSilent }) => !isSilent).length,
    /** As after a failover or a dropped network path. New connections work, unless the database is `down` until `up`. */
    silence: ({ down = false } = {}) => {
      isDown = down;
      pairs.forEach((pair) => (pair.isSilent = true));
    },
    up: () => void (isDown = false),
    stop: () => {
      for (const { app } of pairs) app.destroy();
      server.close();
    },
  };
}
