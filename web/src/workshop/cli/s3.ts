// The high-level `aws s3` commands (ls, mb, rb, cp, rm), which the AWS CLI builds
// on the S3 API. Local paths are files in the terminal's folder.
import { ArgError } from "./coerce.ts";
import { clientFor, type CliContext, type RunResult } from "./run.ts";
import { SERVICE_BY_CLI } from "./services.ts";

type CommandClass = new (input: Record<string, unknown>) => object;

interface S3Path {
  bucket: string;
  key: string;
}

function s3Path(text: string): S3Path | null {
  const m = text.match(/^s3:\/\/([^/]+)\/?(.*)$/);
  return m ? { bucket: m[1], key: m[2] } : null;
}

const local = (path: string) => path.replace(/^\.\//, "");

function stamp(d: unknown): string {
  const date = d instanceof Date ? d : new Date(String(d));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function errorText(e: unknown, op: string): string {
  const name = e instanceof Error ? e.name : "Error";
  const message = e instanceof Error ? e.message : String(e);
  return `An error occurred (${name}) when calling the ${op} operation: ${message}`;
}

export async function runS3(ctx: CliContext, words: string[]): Promise<RunResult> {
  const spec = SERVICE_BY_CLI.get("s3api");
  if (!spec) throw new Error("s3api is not configured");
  const { client, module } = await clientFor(ctx, spec);
  const send = (name: string, input: Record<string, unknown>) => {
    const Command = module[`${name}Command`] as CommandClass;
    return client.send(new Command(input)) as Promise<Record<string, unknown>>;
  };
  const [sub, ...args] = words;
  const paths = args.filter((a) => !a.startsWith("--"));
  const recursive = args.includes("--recursive");

  try {
    if (sub === "ls") {
      const target = paths[0] ? s3Path(paths[0]) : null;
      if (!target) {
        const out = await send("ListBuckets", {});
        const buckets = (out.Buckets as { Name?: string; CreationDate?: Date }[] | undefined) ?? [];
        return { output: buckets.map((b) => `${stamp(b.CreationDate)} ${b.Name ?? ""}`).join("\n"), status: 0 };
      }
      const lines: string[] = [];
      let token: string | undefined;
      do {
        const out = await send("ListObjectsV2", {
          Bucket: target.bucket,
          Prefix: target.key || undefined,
          Delimiter: recursive ? undefined : "/",
          ContinuationToken: token,
        });
        for (const p of (out.CommonPrefixes as { Prefix?: string }[] | undefined) ?? []) {
          lines.push(`${"PRE".padStart(30)} ${(p.Prefix ?? "").slice(target.key.length)}`);
        }
        for (const o of (out.Contents as { Key?: string; Size?: number; LastModified?: Date }[] | undefined) ?? []) {
          const key = o.Key ?? "";
          lines.push(`${stamp(o.LastModified)} ${String(o.Size ?? 0).padStart(10)} ${recursive ? key : key.slice(target.key.length)}`);
        }
        token = out.NextContinuationToken as string | undefined;
      } while (token);
      return { output: lines.join("\n"), status: 0 };
    }

    if (sub === "mb" || sub === "rb") {
      const target = paths[0] ? s3Path(paths[0]) : null;
      if (!target) throw new ArgError(`usage: aws s3 ${sub} s3://bucket`);
      if (sub === "mb") {
        await send("CreateBucket", { Bucket: target.bucket });
        return { output: `make_bucket: ${target.bucket}`, status: 0 };
      }
      if (args.includes("--force")) {
        const out = await send("ListObjectsV2", { Bucket: target.bucket });
        for (const o of (out.Contents as { Key?: string }[] | undefined) ?? []) {
          await send("DeleteObject", { Bucket: target.bucket, Key: o.Key });
        }
      }
      await send("DeleteBucket", { Bucket: target.bucket });
      return { output: `remove_bucket: ${target.bucket}`, status: 0 };
    }

    if (sub === "cp") {
      const [from, to] = paths;
      if (!from || !to) throw new ArgError("usage: aws s3 cp <source> <destination>");
      const src = s3Path(from);
      const dst = s3Path(to);
      if (!src && dst) {
        const bytes = ctx.files.get(local(from));
        if (!bytes) throw new ArgError(`The user-provided path ${from} does not exist.`);
        const key = !dst.key || dst.key.endsWith("/") ? `${dst.key}${local(from).split("/").pop()}` : dst.key;
        await send("PutObject", { Bucket: dst.bucket, Key: key, Body: bytes });
        return { output: `upload: ./${local(from)} to s3://${dst.bucket}/${key}`, status: 0 };
      }
      if (src && !dst) {
        const out = await send("GetObject", { Bucket: src.bucket, Key: src.key });
        const body = out.Body as { transformToByteArray: () => Promise<Uint8Array> };
        const name = to === "." || to.endsWith("/") ? `${local(to === "." ? "" : to)}${src.key.split("/").pop()}` : local(to);
        ctx.files.set(name, await body.transformToByteArray());
        return { output: `download: s3://${src.bucket}/${src.key} to ./${name}`, status: 0 };
      }
      if (src && dst) {
        const key = !dst.key || dst.key.endsWith("/") ? `${dst.key}${src.key.split("/").pop()}` : dst.key;
        await send("CopyObject", { Bucket: dst.bucket, Key: key, CopySource: `${src.bucket}/${src.key}` });
        return { output: `copy: s3://${src.bucket}/${src.key} to s3://${dst.bucket}/${key}`, status: 0 };
      }
      throw new ArgError("aws s3 cp needs at least one s3:// path");
    }

    if (sub === "rm") {
      const target = paths[0] ? s3Path(paths[0]) : null;
      if (!target) throw new ArgError("usage: aws s3 rm s3://bucket/key");
      await send("DeleteObject", { Bucket: target.bucket, Key: target.key });
      return { output: `delete: s3://${target.bucket}/${target.key}`, status: 0 };
    }
  } catch (e) {
    if (e instanceof ArgError) throw e;
    return { output: errorText(e, sub ?? "s3"), status: 1 };
  }
  return {
    output: "aws s3 supports ls, mb, rb, cp and rm here. For every other S3 call use aws s3api (aws s3api help).",
    status: 252,
  };
}
