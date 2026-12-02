import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { storage } from '../lib/firebase.ts';
import { api } from './api.ts';

export interface UploadResult {
  url: string;
  storagePath: string;
}

/**
 * Uploads a trip documentation or cargo image.
 * Attempts upload to Firebase Storage first (generating public/download URL & storage path).
 * If Firebase Storage is unavailable or restricted in the environment, seamlessly falls back
 * to server storage so operational registration is never interrupted.
 */
export async function uploadTripImage(
  file: File | Blob,
  folder: 'agendamentos' | 'produtos' | 'refeicoes',
  customFilename?: string
): Promise<UploadResult> {
  const timestamp = Date.now();
  const random = Math.random().toString(36).slice(2, 8);
  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'png';
  const cleanName = customFilename
    ? customFilename.replace(/[^a-zA-Z0-9._-]/g, '_')
    : `${folder}_${timestamp}_${random}.${ext}`;
  const storagePath = `trips/${folder}/${cleanName}`;

  try {
    const fileRef = ref(storage, storagePath);
    const metadata = {
      contentType: file.type || 'image/png',
      customMetadata: {
        folder,
        uploadedAt: new Date().toISOString(),
      },
    };

    const snapshot = await uploadBytes(fileRef, file, metadata);
    const url = await getDownloadURL(snapshot.ref);
    return { url, storagePath };
  } catch (firebaseErr) {
    console.warn(
      `Firebase Storage direct upload note for ${storagePath}:`,
      firebaseErr instanceof Error ? firebaseErr.message : firebaseErr
    );

    // Reliable fallback via application server
    return await api.uploadAttachment(file, folder, cleanName);
  }
}
