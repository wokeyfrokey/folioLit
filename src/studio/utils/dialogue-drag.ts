/**
 * Shared `.dialogue` file drag payload for sidebar + File System Gallery.
 * Consumers: `.foliomap` canvas drop (scriptref JSON), folder move targets
 * (file id), and Thought Connections branch linking.
 */
export const DIALOGUE_DRAG_FILE_ID_MIME = "application/mss-file-id";
export const DIALOGUE_DRAG_SCRIPT_REF_MIME = "application/x-foliolit-scriptref";

export interface DialogueDragPayloadFile {
  fileId: string;
  repoPath: string;
  fileName: string;
}

export function setDialogueDragPayload(
  dataTransfer: Pick<DataTransfer, "setData">,
  file: DialogueDragPayloadFile
): void {
  dataTransfer.setData(DIALOGUE_DRAG_FILE_ID_MIME, file.fileId);
  dataTransfer.setData(
    DIALOGUE_DRAG_SCRIPT_REF_MIME,
    JSON.stringify({ path: file.repoPath, kind: "file", label: file.fileName })
  );
}
