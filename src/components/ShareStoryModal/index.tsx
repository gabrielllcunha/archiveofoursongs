import { useEffect, useState } from "react";
import Image from "next/image";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { Spinner } from "../Spinner";
import { useToast } from "../Toast";
import { canShareStoryFiles, downloadShareStoryCard, renderShareStoryCard, shareShareStoryCard, type ShareStoryPayload } from "@/utils/shareStoryCard";
import styles from "./styles.module.scss";

interface ShareStoryModalProps {
  payload: ShareStoryPayload | null;
  onOpenChange: (open: boolean) => void;
}

export function ShareStoryModal({ payload, onOpenChange }: ShareStoryModalProps) {
  const { show: showToast } = useToast();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shareSupported, setShareSupported] = useState(false);

  useEffect(() => {
    setShareSupported(canShareStoryFiles());
  }, []);

  useEffect(() => {
    if (!payload) {
      setPreviewUrl(null);
      setBlob(null);
      setError("");
      setBusy(false);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    setBusy(true);
    setError("");
    setPreviewUrl(null);
    setBlob(null);

    void renderShareStoryCard(payload).then((nextBlob) => {
      if (cancelled) return;
      objectUrl = URL.createObjectURL(nextBlob);
      setBlob(nextBlob);
      setPreviewUrl(objectUrl);
    }).catch(() => {
      if (!cancelled) setError("Could not create the collage image.");
    }).finally(() => {
      if (!cancelled) setBusy(false);
    });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [payload]);

  const handleSave = () => {
    if (!blob || !payload) return;
    downloadShareStoryCard(blob, payload);
    showToast({ title: "Collage saved", description: "Add it to your Instagram story from your photos.", variant: "success" });
  };

  const handleShare = async () => {
    if (!blob || !payload) return;
    const result = await shareShareStoryCard(blob, payload);
    if (result === "downloaded") {
      showToast({ title: "Collage saved", description: "Add it to your Instagram story from your photos.", variant: "success" });
    }
  };

  return (
    <Dialog open={Boolean(payload)} onOpenChange={onOpenChange} contentClassName={styles.dialog}>
      <h2 className={styles.title}>Share this year</h2>
      <p className={styles.subtitle}>A story-sized collage of the 12 months, ready to post or save.</p>
      <div className={styles.previewWrap}>
        {busy ? (
          <div className={styles.loading}><Spinner size="large" /></div>
        ) : error ? (
          <p className={styles.error}>{error}</p>
        ) : previewUrl ? (
          <Image src={previewUrl} alt="Year collage preview" width={1080} height={1920} className={styles.preview} unoptimized />
        ) : null}
      </div>
      <div className={styles.actions}>
        <Button variant="secondary" onClick={handleSave} disabled={!blob || busy}>Save image</Button>
        <Button variant="primary" onClick={() => void handleShare()} disabled={!blob || busy}>{shareSupported ? "Share" : "Save and share"}</Button>
      </div>
      <p className={styles.hint}>Instagram stories work best from a saved image on your phone.</p>
    </Dialog>
  );
}
