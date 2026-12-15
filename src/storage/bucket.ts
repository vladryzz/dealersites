import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

let client: S3Client | undefined;

function env(name: "S3_ENDPOINT" | "S3_BUCKET" | "S3_ACCESS_KEY" | "S3_SECRET_KEY"): string {
  const value = process.env[name];
  // Name the variable only; never echo any value, these include credentials.
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function bucketName(): string {
  return env("S3_BUCKET");
}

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

/** Reads one object from the private bucket as UTF-8 text. */
export async function getObjectText(key: string): Promise<string> {
  const bucket = bucketName();
  const res = await getClient().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!res.Body) throw new Error(`Object "${key}" is empty`);
  return res.Body.transformToString("utf-8");
}
