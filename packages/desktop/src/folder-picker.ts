/**
 * Workspace folder selection.
 *
 * The C# folder browser retired with the native helpers; every platform now
 * uses manual absolute-path entry (the management panel validates the path
 * the same way for all OSes). This keeps a single code path with no
 * per-platform GUI binary.
 */

/** Absolute folder paths are entered manually; the panel validates them. */
export async function pickWorkspaceFolder(_start: string | null): Promise<string | null> {
  throw new Error("Enter the absolute folder path on this platform");
}
