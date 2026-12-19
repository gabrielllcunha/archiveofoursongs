import classNames from "classnames";
import styles from "./styles.module.scss";
import { ImageIcon } from "@radix-ui/react-icons";
import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { extractAlbumAccentColor, peekAlbumAccentColor } from "@/utils/albumAccentColor";
import { subscribeSoundtrackPulse } from "@/utils/soundtrackPulse";

interface MonthItemProps {
  month: string;
  imageUrl?: string;
  name?: string;
  artist?: string;
  scrobbles?: number;
  rounded?: boolean;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  playing?: boolean;
}

export function MonthItem({ month, imageUrl, name, artist, scrobbles, rounded, onClick, onMouseEnter, onMouseLeave, playing }: MonthItemProps) {
  const [accent, setAccent] = useState<string | null>(() => (imageUrl ? peekAlbumAccentColor(imageUrl) : null));
  const accentColor = (imageUrl ? peekAlbumAccentColor(imageUrl) : null) ?? accent;
  const imageBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!imageUrl) {
      setAccent(null);
      return;
    }
    const cached = peekAlbumAccentColor(imageUrl);
    if (cached) {
      setAccent(cached);
      return;
    }
    let cancelled = false;
    void extractAlbumAccentColor(imageUrl).then((color) => {
      if (!cancelled && color) setAccent(color);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  useEffect(() => {
    const node = imageBoxRef.current;
    if (!node) return;
    if (!playing) {
      node.style.setProperty("--month-pulse", "0");
      return;
    }
    return subscribeSoundtrackPulse((pulse) => {
      node.style.setProperty("--month-pulse", pulse.toFixed(3));
    });
  }, [playing]);

  return (
    <div className={styles.monthItem} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      <div className={styles.monthName}>{month}</div>
      <div
        ref={imageBoxRef}
        className={classNames(styles.imageBox, {
          [styles.rounded]: rounded,
          [styles.interactive]: Boolean(onClick),
          [styles.playing]: Boolean(playing),
        })}
        style={playing ? ({ "--month-accent": accentColor ?? "255, 255, 255", "--month-pulse": "0" } as CSSProperties) : undefined}
        onClick={onClick}
        onKeyDown={
          onClick
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onClick();
                }
              }
            : undefined
        }
        role={onClick ? "button" : undefined}
        tabIndex={onClick ? 0 : undefined}
      >
        {imageUrl ? (
          <Image
            src={imageUrl}
            width={150}
            height={150}
            alt={name || ""}
            className={styles.image}
          />
        ) : (
          <div className={styles.placeholderWrapper}>
            <ImageIcon className={styles.placeholderIcon} />
          </div>
        )}
      </div>
      <div className={classNames(styles.itemMeta, rounded && styles.itemMetaArtist)}>
        {rounded ? (
          <>
            {name && <span className={styles.itemName} title={name}>{name}</span>}
            {scrobbles && <span className={styles.scrobblesQty}><b>{scrobbles}</b> scrobbles</span>}
          </>
        ) : (
          <>
            {name && <span className={styles.itemName} title={`❝${name}❞`}>❝{name}❞</span>}
            {artist && <span className={styles.artistName} title={`by ${artist}`}>by {artist}</span>}
            {scrobbles && <span className={styles.scrobblesQty}><b>{scrobbles}</b> scrobbles</span>}
          </>
        )}
      </div>
    </div>
  );
}
