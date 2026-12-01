import "server-only";
import { ExternalServiceError } from "@/lib/errors";
import { serverDb, type Db } from "../db";

// Supabase Storage. Two buckets (migration 20261201000000_init.sql):
//   ads    — public: final ad PNGs and scenes, served to the browser by URL
//   assets — private: logos, fonts, guide images, read only by the server
export type Bucket = "ads" | "assets";

export function storageClient(db: Db = serverDb()) {
  return {
    async upload(bucket: Bucket, path: string, bytes: Buffer, contentType: string): Promise<string> {
      const { error } = await db.storage.from(bucket).upload(path, bytes, { contentType, upsert: true });
      if (error) throw new ExternalServiceError("storage", "upload_failed", `Upload to ${bucket}/${path} failed: ${error.message}`, true);
      return path;
    },

    publicUrl(path: string): string {
      return db.storage.from("ads").getPublicUrl(path).data.publicUrl;
    },

    async remove(bucket: Bucket, paths: string[]): Promise<void> {
      const { error } = await db.storage.from(bucket).remove(paths);
      if (error) throw new ExternalServiceError("storage", "remove_failed", `Removing from ${bucket} failed: ${error.message}`, true);
    },

    /** A short-lived URL for a file in the private assets bucket (the brand kit card's logo previews). */
    async signedUrl(path: string, expiresInSeconds = 3600): Promise<string | null> {
      const { data, error } = await db.storage.from("assets").createSignedUrl(path, expiresInSeconds);
      return error || !data ? null : data.signedUrl;
    },

    async download(bucket: Bucket, path: string): Promise<Buffer> {
      const { data, error } = await db.storage.from(bucket).download(path);
      if (error || !data) throw new ExternalServiceError("storage", "download_failed", `Download of ${bucket}/${path} failed`, true);
      return Buffer.from(await data.arrayBuffer());
    },
  };
}
