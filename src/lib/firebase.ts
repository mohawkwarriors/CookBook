import type { Firestore } from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

const databaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

export const isFirebaseConfigured = Boolean(
  firebaseConfig &&
    typeof firebaseConfig.projectId === "string" &&
    firebaseConfig.projectId.trim().length > 0 &&
    typeof firebaseConfig.apiKey === "string" &&
    firebaseConfig.apiKey.trim().length > 0
);

let firestoreModulePromise: Promise<typeof import("firebase/firestore")> | null = null;
let firestoreDbPromise: Promise<Firestore> | null = null;

export function loadFirestoreModule(): Promise<typeof import("firebase/firestore")> {
  if (!firestoreModulePromise) {
    firestoreModulePromise = import("firebase/firestore").catch((err) => {
      firestoreModulePromise = null;
      throw err;
    });
  }
  return firestoreModulePromise;
}

/**
 * Lazily initializes Firebase App + Firestore with IndexedDB persistent multi-tab cache
 * so the 659 kB Firebase SDK never blocks initial page render or first paint.
 */
export function getFirestoreDb(): Promise<Firestore> {
  if (!firestoreDbPromise) {
    firestoreDbPromise = (async () => {
      const [{ initializeApp, getApps }, firestore] = await Promise.all([
        import("firebase/app"),
        loadFirestoreModule(),
      ]);

      const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
      try {
        return firestore.initializeFirestore(
          app,
          {
            localCache: firestore.persistentLocalCache({
              tabManager: firestore.persistentMultipleTabManager(),
            }),
          },
          databaseId
        );
      } catch {
        return firestore.getFirestore(app, databaseId);
      }
    })().catch((err) => {
      firestoreDbPromise = null;
      throw err;
    });
  }
  return firestoreDbPromise;
}

