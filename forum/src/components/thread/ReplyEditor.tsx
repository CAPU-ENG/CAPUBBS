import { appendGalleryImageQuote, type GalleryImageQuote } from '../../utils/galleryQuote';
import { DialogPresence } from '../layout/DialogPresence';
import { Save, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LoadingSpinner as LoaderCircle } from '../layout/LoadingSpinner';
import {
  getRichTextEditorHtmlValue,
  getRichTextEditorStorageValue,
  type RichTextEditorValue,
} from "../editor/RichTextEditor";
import {
  uploadThreadAttachments,
  type ThreadAttachmentUploadProgress,
} from "../../api/thread";
import { POST_CONTENT_MAX_LENGTH, POST_CONTENT_TOO_LONG_MESSAGE, publishThreadContent } from "../../api/threadPublishing";
import { useAutoSaveEnabled } from "../../hooks/useAssistiveFeatures";
import {
  readDefaultSignatureIndex,
  saveDefaultSignatureIndex,
} from "../../utils/defaultSignature";
import { queueLocalDraftCleanup } from "../../utils/draftCleanup";
import {
  appendFloorQuote,
  normalizeFloorQuotesForLegacyStorage,
} from "../../utils/floorQuote";
import {
  deleteStoredReplyDraftForThread,
  readStoredReplyDraftForThread,
  saveStoredReplyDraft,
  type ReplyDraftSaveFailureReason,
  type StoredReplyAttachment,
  type StoredReplyDraft,
} from "../../utils/replyDraftStorage";
import { toForumHref } from "../../utils/forumBasePath";
import { getThreadFloorHref } from "../../utils/threadRoutes";
import {
  formatPostEditorBytes,
  formatPostEditorPreviewTimestamp,
  hasPostEditorCustomColors,
  hasPostEditorContent,
  AUTO_SAVE_STATUS,
  PostEditor,
  PostEditorPreviewDialog,
  type PostEditorPreviewAuthor,
} from "./PostEditor";
import { Button } from '../Button';
import { DraftRestoreCard } from './DraftRestoreCard';
import { useConfirmDialog } from '../ConfirmDialog';
import { isBeforeCurrentCapuYear } from '../../utils/capuYear';
import { LoadingState } from '../layout/LoadingState';

export type QuoteRequest = {
  author: string;
  authorHref: string;
  floor: number;
  floorHref: string;
  quote?: string;
  image?: GalleryImageQuote;
  requestId: number;
};

type ReplyAttachment = StoredReplyAttachment & { restored?: boolean };

const AUTO_SAVE_DELAY_MS = 1_200;
const LAST_THREAD_PAGE = 2_147_483_647;

export function ReplyEditor({
  bid,
  board,
  boardHref,
  editorRef,
  lastReplyAt,
  ownerKey,
  previewAuthor,
  previewFloor,
  previewSignatures,
  quoteRequest,
  tid,
  threadTitle,
}: {
  bid: number;
  board: string;
  boardHref: string;
  editorRef: React.RefObject<HTMLElement | null>;
  lastReplyAt: string;
  ownerKey: string;
  previewAuthor: PostEditorPreviewAuthor;
  previewFloor: number;
  previewSignatures: string[];
  quoteRequest: QuoteRequest | null;
  tid: number;
  threadTitle: string;
}) {
  const autoSaveEnabled = useAutoSaveEnabled();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [editorValue, setEditorValue] = useState<RichTextEditorValue>({
    content: "",
    mode: "rich",
  });
  const [signatureIndex, setSignatureIndex] = useState(() => readDefaultSignatureIndex(ownerKey));
  const [attachments, setAttachments] = useState<ReplyAttachment[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewConfirming, setPreviewConfirming] = useState(false);
  const [previewedAt, setPreviewedAt] = useState("");
  const [focusRequest, setFocusRequest] = useState(0);
  const [status, setStatus] = useState("");
  const [statusIsError, setStatusIsError] = useState(false);
  const [isUploadingAttachments, setIsUploadingAttachments] = useState(false);
  const [attachmentUploadProgress, setAttachmentUploadProgress] = useState<ThreadAttachmentUploadProgress | null>(null);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [savedDraftSnapshot, setSavedDraftSnapshot] = useState(() => getReplyDraftSnapshot(
    { content: "", mode: "rich" },
    readDefaultSignatureIndex(ownerKey),
    [],
  ));
  const [pendingDraft, setPendingDraft] = useState<StoredReplyDraft | null>(null);
  const [draftCheckComplete, setDraftCheckComplete] = useState(false);
  const [isDeletingDraft, setIsDeletingDraft] = useState(false);
  const appliedQuoteRequestRef = useRef(0);
  const lastAutoSaveAttemptRef = useRef<string | null>(null);
  const currentDraftSnapshot = getReplyDraftSnapshot(editorValue, signatureIndex, attachments);

  useEffect(() => {
    let active = true;
    void readStoredReplyDraftForThread(bid, tid, ownerKey)
      .catch(() => null)
      .then((draft) => {
        if (!active) return;
        setPendingDraft(draft);
        setDraftCheckComplete(true);
      });
    return () => { active = false; };
  }, [bid, ownerKey, tid]);

  const draftDecisionPending = !draftCheckComplete || pendingDraft !== null;

  useEffect(() => {
    if (
      draftDecisionPending
      || !quoteRequest
      || appliedQuoteRequestRef.current === quoteRequest.requestId
    ) return;
    appliedQuoteRequestRef.current = quoteRequest.requestId;

    if (quoteRequest.image) {
      const image = quoteRequest.image;
      setEditorValue((current) => appendGalleryImageQuote(current, image, quoteRequest));
    } else if (quoteRequest.quote) {
      setEditorValue((current) => appendFloorQuote(current, quoteRequest));
    }
    setFocusRequest((request) => request + 1);
    setStatus("");
    setStatusIsError(false);
  }, [draftDecisionPending, quoteRequest]);

  useEffect(() => {
    if (
      !autoSaveEnabled
      || currentDraftSnapshot === savedDraftSnapshot
      || currentDraftSnapshot === lastAutoSaveAttemptRef.current
      || isSavingDraft
      || isPublishing
      || isUploadingAttachments
      || (!hasPostEditorContent(editorValue) && attachments.length === 0)
    ) return;

    const timer = window.setTimeout(() => { void saveDraft(true); }, AUTO_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [
    attachments.length,
    autoSaveEnabled,
    currentDraftSnapshot,
    isPublishing,
    isSavingDraft,
    isUploadingAttachments,
    savedDraftSnapshot,
  ]);

  function restorePendingDraft() {
    if (!pendingDraft) return;
    const restoredSignatureIndex = pendingDraft.signatureIndex ?? signatureIndex;
    const restoredAttachments = pendingDraft.attachments.map((attachment) => ({ ...attachment, restored: true }));
    setEditorValue(pendingDraft.editor);
    setSignatureIndex(restoredSignatureIndex);
    setAttachments(restoredAttachments);
    setSavedDraftId(pendingDraft.id);
    setSavedDraftSnapshot(getReplyDraftSnapshot(pendingDraft.editor, restoredSignatureIndex, restoredAttachments));
    setPendingDraft(null);
    setFocusRequest((request) => request + 1);
    setStatus("已恢复草稿");
    setStatusIsError(false);
  }

  async function removePendingDraft() {
    if (!pendingDraft || isDeletingDraft) return;
    if (!(await confirm({
      cancelLabel: "取消",
      confirmLabel: "删除",
      danger: true,
      message: "删除后无法恢复。",
      title: "删除草稿",
    }))) return;

    setIsDeletingDraft(true);
    try {
      await deleteStoredReplyDraftForThread(bid, tid, ownerKey);
      setPendingDraft(null);
      setStatus("");
      setStatusIsError(false);
    } catch {
      setStatus("草稿删除失败，请稍后重试");
      setStatusIsError(true);
    } finally {
      setIsDeletingDraft(false);
    }
  }

  function updateEditorValue(nextValue: RichTextEditorValue) {
    setEditorValue(nextValue);
    setStatus("");
    setStatusIsError(false);
  }

  async function addAttachments(files: File[]) {
    if (files.length === 0 || isUploadingAttachments) return;
    const oversizedFile = files.find((file) => file.size > 5 * 1024 * 1024);
    if (oversizedFile) {
      setStatus(`${oversizedFile.name} 超过 5MB，无法上传。`);
      setStatusIsError(true);
      return;
    }

    setStatus(files.length > 1 ? `正在上传 ${files.length} 个附件…` : `正在上传 ${files[0].name}…`);
    setStatusIsError(false);
    setIsUploadingAttachments(true);
    try {
      const results = await uploadThreadAttachments(files, setAttachmentUploadProgress);
      const uploaded = results.flatMap((result, index) => result.status === "fulfilled"
        ? [{
          ...result.value,
          lastModified: files[index].lastModified,
          type: files[index].type || "application/octet-stream",
        }]
        : []);
      const failedCount = results.length - uploaded.length;
      if (uploaded.length > 0) setAttachments((current) => [...current, ...uploaded]);
      setStatus(failedCount > 0
        ? `已添加 ${uploaded.length} 个附件，${failedCount} 个上传失败。`
        : `已添加 ${uploaded.length} 个附件`);
      setStatusIsError(failedCount > 0);
    } finally {
      setIsUploadingAttachments(false);
      setAttachmentUploadProgress(null);
    }
  }

  function removeAttachment(id: string) {
    setAttachments((current) => current.filter((attachment) => attachment.id !== id));
    setStatus("");
    setStatusIsError(false);
  }

  async function saveDraft(automatic = false) {
    if (isSavingDraft) return;
    if (automatic) lastAutoSaveAttemptRef.current = currentDraftSnapshot;
    if (!hasPostEditorContent(editorValue) && attachments.length === 0) {
      setStatus("没有可保存的内容");
      setStatusIsError(true);
      return;
    }

    setIsSavingDraft(true);
    if (!automatic) setStatus("正在保存草稿…");
    setStatusIsError(false);

    try {
      const saveResult = await saveStoredReplyDraft(
        {
          attachments: attachments.map(({ restored: _restored, ...attachment }) => attachment),
          bid,
          board,
          boardHref,
          editor: getRichTextEditorStorageValue(editorValue),
          excerpt: getReplyDraftExcerpt(editorValue, attachments),
          id: savedDraftId ?? undefined,
          signatureIndex,
          threadTitle,
          tid,
        },
        ownerKey,
      );

      if (!saveResult.ok) {
        setStatus(getReplyDraftSaveError(saveResult.reason));
        setStatusIsError(true);
        return;
      }

      setSavedDraftId(saveResult.draft.id);
      setSavedDraftSnapshot(currentDraftSnapshot);
      setStatus(automatic ? AUTO_SAVE_STATUS : "已存入草稿箱，可前往个人中心-草稿箱查看");
    } finally {
      setIsSavingDraft(false);
    }
  }

  async function publishReply() {
    if (isPublishing || isUploadingAttachments) return;
    if (!hasPostEditorContent(editorValue)) {
      setStatus("请先填写回复内容");
      setStatusIsError(true);
      setFocusRequest((request) => request + 1);
      return;
    }

    const html = normalizeFloorQuotesForLegacyStorage(getRichTextEditorHtmlValue(editorValue));
    if (html.length > POST_CONTENT_MAX_LENGTH) {
      setStatus(POST_CONTENT_TOO_LONG_MESSAGE);
      setStatusIsError(true);
      return;
    }

    if (isBeforeCurrentCapuYear(lastReplyAt) && !(await confirm({
      cancelLabel: "再想想",
      confirmLabel: "仍要回复",
      message: `本帖最后回复于${lastReplyAt.slice(0, 10)}，现在回复属于顶老帖行为，可能违反相关版规。确定要回复吗？`,
      title: "回复旧帖",
    }))) return;

    setIsPublishing(true);
    setStatus("正在发布回复…");
    setStatusIsError(false);
    try {
      const published = await publishThreadContent({
        attachments: attachments.map((attachment) => attachment.id).join(" "),
        author: ownerKey,
        bid,
        signatureIndex,
        text: html,
        tid,
        title: `Re: ${threadTitle}`,
      });
      saveDefaultSignatureIndex(signatureIndex, ownerKey);
      queueLocalDraftCleanup({ bid, ownerKey, tid, type: "reply" });

      if (!published.pid) {
        const params = new URLSearchParams({
          bid: String(published.bid),
          p: String(LAST_THREAD_PAGE),
          tid: String(published.tid ?? tid),
        });
        window.location.href = `${toForumHref(`/?${params.toString()}`)}#last-floor`;
        return;
      }
      window.location.href = getThreadFloorHref(published.bid, published.tid ?? tid, published.pid);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "回复发布失败，请稍后重试。");
      setStatusIsError(true);
      setIsPublishing(false);
    }
  }

  function openPreview(confirming = false) {
    if (!hasPostEditorContent(editorValue)) {
      setStatus("请先填写回复内容");
      setFocusRequest((request) => request + 1);
      return;
    }

    setPreviewedAt(formatPostEditorPreviewTimestamp(new Date()));
    setPreviewConfirming(confirming);
    setPreviewOpen(true);
    setStatus("");
    setStatusIsError(false);
  }

  if (!draftCheckComplete) {
    return <LoadingState className="thread-reply-loading" label="正在准备回复编辑器" variant="panel" />;
  }

  if (pendingDraft) {
    return (
      <>
        <DraftRestoreCard
          deleting={isDeletingDraft}
          editorRef={editorRef}
          error={statusIsError ? status : undefined}
          excerpt={pendingDraft.excerpt}
          heading="回复草稿"
          id="reply-editor"
          onDelete={() => void removePendingDraft()}
          onRestore={restorePendingDraft}
          updatedAt={pendingDraft.updatedAt}
        />
        {confirmDialog}
      </>
    );
  }

  return (
    <>
      <PostEditor
        ariaLabel={`回复主题：${threadTitle}`}
        attachmentDialogDescription="文件会立即上传，并在发布回复后关联到内容"
        attachments={attachments}
        editorRef={editorRef}
        editorValue={editorValue}
        focusRequest={focusRequest}
        heading="写回复"
        headingMeta={`Re: ${threadTitle}`}
        id="reply-editor"
        name="reply-signature"
        formatAttachmentMeta={(attachment) => formatPostEditorBytes(attachment.size)}
        onAddAttachments={(files) => void addAttachments(files)}
        onChange={updateEditorValue}
        onPreview={() => openPreview()}
        onRemoveAttachment={removeAttachment}
        onSignatureChange={(value) => {
          setSignatureIndex(value);
          setStatus("");
          setStatusIsError(false);
        }}
        onSubmit={() => {
          if (!isPublishing && !isUploadingAttachments && hasPostEditorCustomColors(editorValue)) openPreview(true);
          else void publishReply();
        }}
        previewDisabled={!hasPostEditorContent(editorValue)}
        secondaryActions={(
          <Button disabled={isSavingDraft || isPublishing} onClick={() => void saveDraft()} type="button">
            {isSavingDraft ? <LoaderCircle size={15} /> : <Save size={15} />}
            {isSavingDraft ? "保存中" : "保存草稿"}
          </Button>
        )}
        signatureIndex={signatureIndex}
        status={status}
        statusIsError={statusIsError}
        submitDisabled={isPublishing || isUploadingAttachments}
        submitIcon={isPublishing ? <LoaderCircle size={15} /> : <Send size={15} />}
        submitLabel={isPublishing ? "正在发布" : "发布回复"}
        attachmentUploadProgress={attachmentUploadProgress}
        uploadingAttachments={isUploadingAttachments}
      />
      {confirmDialog}
      <DialogPresence>{previewOpen && (
        <PostEditorPreviewDialog
          attachments={attachments}
          confirm={previewConfirming ? {
            icon: <Send size={15} />,
            label: "发布回复",
            onConfirm: () => {
              setPreviewOpen(false);
              void publishReply();
            },
          } : undefined}
          editorValue={editorValue}
          label="回复预览"
          onClose={() => setPreviewOpen(false)}
          previewAuthor={previewAuthor}
          previewFloor={previewFloor}
          previewSignature={signatureIndex > 0 ? previewSignatures[signatureIndex - 1] : undefined}
          previewedAt={previewedAt}
          title={`Re: ${threadTitle}`}
        />
      )}</DialogPresence>
    </>
  );
}

function getReplyDraftExcerpt(value: RichTextEditorValue, attachments: ReplyAttachment[]) {
  let excerpt = value.content;

  if (value.mode === "rich" || value.mode === "html") {
    const container = document.createElement("div");
    container.innerHTML = value.content;
    excerpt = container.textContent ?? "";
  } else {
    excerpt = value.content.replace(/[#*_>`\-[\]()~]/g, " ");
  }

  const normalizedExcerpt = excerpt.replace(/\s+/g, " ").trim();
  if (normalizedExcerpt) return normalizedExcerpt.slice(0, 120);
  return attachments.length > 0 ? "附件回复草稿" : "空白回复草稿";
}

function getReplyDraftSnapshot(
  editorValue: RichTextEditorValue,
  signatureIndex: number,
  attachments: ReplyAttachment[],
) {
  return JSON.stringify({
    attachments: attachments.map(({ restored: _restored, ...attachment }) => attachment),
    editor: getRichTextEditorStorageValue(editorValue),
    signatureIndex,
  });
}

function getReplyDraftSaveError(reason: ReplyDraftSaveFailureReason) {
  if (reason === "missing-owner") return "无法确认登录用户，请刷新页面后重试";
  if (reason === "quota") return "草稿内容过大或本机草稿空间已满";
  if (reason === "unavailable") return "浏览器已禁用本站本地存储，请调整隐私设置后重试";
  return "草稿保存失败，请稍后重试";
}
