import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

let client: S3Client | undefined;

function env(name: "S3_ENDPOINT" | "S3_BUCKET" | "S3_FEED_BUCKET" | "S3_ACCESS_KEY" | "S3_SECRET_KEY"): string {
  const value = process.env[name];
  // Name the variable only; never echo any value, these include credentials.
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The bucket with the ID scans. The dealers' car files have another one, so whoever delivers those can't touch a scan. */
const scanBucket = () => env("S3_BUCKET");

function getClient(): S3Client {
  client ??= new S3Client({
    endpoint: env("S3_ENDPOINT"),
    // S3-compatible stores ignore the region but the SDK requires one.
    region: "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: env("S3_ACCESS_KEY"), secretAccessKey: env("S3_SECRET_KEY") },
  });
  return client;
}

async function read(bucket: string, key: string, timeoutMs?: number): Promise<{ text: string; changedAt: Date | null }> {
  const command = new GetObjectCommand({ Bucket: bucket, Key: key });
  const res = await getClient().send(command, timeoutMs ? { abortSignal: AbortSignal.timeout(timeoutMs) } : {});
  if (!res.Body) throw new Error(`Object "${key}" is empty`);
  return { text: await res.Body.transformToString("utf-8"), changedAt: res.LastModified ?? null };
}

/** Reads one object from the bucket for ID scans as UTF-8 text, within `timeoutMs` if that is given. */
export const getObjectText = async (key: string, timeoutMs?: number): Promise<string> => (await read(scanBucket(), key, timeoutMs)).text;

/** A dealer's car file, and when it was last written, if the storage says so. */
export const getFeedFile = async (key: string) => read(env("S3_FEED_BUCKET"), key);

/** Attempts included. Together with everything else a form starts, it has to fit in the host's 60 seconds. */
const WRITE_TIMEOUT_MS = 10_000;
const timeLimit = () => ({ abortSignal: AbortSignal.timeout(WRITE_TIMEOUT_MS) });

/** Writes one object to the bucket for ID scans. If it fails, the object may be there all the same. */
export async function putObjectText(key: string, text: string): Promise<void> {
  const command = new PutObjectCommand({ Bucket: scanBucket(), Key: key, Body: text, ContentType: "text/plain" });
  await getClient().send(command, timeLimit());
}

/** Deletes one object. It is no error if there is none. */
export async function deleteObject(key: string): Promise<void> {
  await getClient().send(new DeleteObjectCommand({ Bucket: scanBucket(), Key: key }), timeLimit());
}
