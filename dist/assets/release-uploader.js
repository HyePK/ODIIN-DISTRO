/* Direct-to-storage, lossless resumable uploads. No credentials are persisted here. */
window.uploadReleaseFiles = async function ({client, userId, supabaseUrl, files, onProgress}) {
  if (!window.tus?.Upload) throw new Error('The upload component did not load. Refresh this page and retry.');
  const host = new URL(supabaseUrl);
  host.hostname = host.hostname.replace(/\.supabase\.co$/, '.storage.supabase.co');
  const endpoint = `${host.origin}/storage/v1/upload/resumable`;
  const bytes = files.map(f => f.done ? f.file.size : 0);
  const total = files.reduce((n, f) => n + f.file.size, 0);
  function report() { onProgress(bytes.reduce((a, b) => a + b, 0), total); }
  report();
  const results = await Promise.allSettled(files.map(async (entry, i) => {
    if (entry.done) return;
    await new Promise((resolve, reject) => {
      const upload = new tus.Upload(entry.file, {
        endpoint,
        chunkSize: 6 * 1024 * 1024,
        retryDelays: [0, 1000, 3000, 5000, 10000, 20000],
        uploadDataDuringCreation: true,
        removeFingerprintOnSuccess: true,
        headers: {'x-upsert': 'false'},
        metadata: {bucketName: entry.bucket, objectName: entry.path, contentType: entry.mime, cacheControl: '3600'},
        fingerprint: async () => JSON.stringify([endpoint, userId, entry.bucket, entry.path, entry.file.name, entry.file.size, entry.file.lastModified]),
        onBeforeRequest: async request => {
          const {data, error} = await client.auth.getSession();
          if (error || !data.session || data.session.user.id !== userId) throw new Error('Your session changed. Sign in again before retrying your upload.');
          request.setHeader('authorization', `Bearer ${data.session.access_token}`);
        },
        onProgress: sent => { bytes[i] = Math.min(sent, entry.file.size); report(); },
        onSuccess: () => { bytes[i] = entry.file.size; entry.complete(); report(); resolve(); },
        onError: reject
      });
      // Browser privacy settings may disable resume storage; uploading still works.
      upload.findPreviousUploads().catch(() => []).then(previous => {
        if (previous.length) upload.resumeFromPreviousUpload(previous[previous.length - 1]);
        upload.start();
      }).catch(reject);
    });
  }));
  // Wait for both transfers before enabling retry: never overlap attempts.
  const failed = results.find(r => r.status === 'rejected');
  if (failed) throw new Error('Upload interrupted. Keep the same files selected and click Retry upload to resume. ' + (failed.reason?.message || 'Check your connection.'));
};
