import classNames from "classnames";
import styles from "./styles.module.scss";
import { ImageIcon } from "@radix-ui/react-icons";
import Image from "next/image";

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
  layout?: "grid" | "list";
  rank?: number;
}

export function MonthItem({ month, imageUrl, name, artist, scrobbles, rounded, onClick, onMouseEnter, onMouseLeave, layout = "grid", rank }: MonthItemProps) {
  const handleImageMouseLeave = (event: { currentTarget: HTMLDivElement }) => {
    if (!onMouseLeave) return;
    const imageBox = event.currentTarget;
    window.requestAnimationFrame(() => {
      if (imageBox.matches(":hover")) return;
      onMouseLeave();
    });
  };

  return (
    <div
      className={classNames(styles.monthItem, onClick && styles.interactiveMonth, layout === "list" && styles.monthItemList, layout === "list" && onClick && styles.interactive)}
      onClick={layout === "list" ? onClick : undefined}
      onKeyDown={
        layout === "list" && onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      role={layout === "list" && onClick ? "button" : undefined}
      tabIndex={layout === "list" && onClick ? 0 : undefined}
    >
      {layout === "list" ? <div className={styles.rank}>{rank}</div> : <div className={styles.monthName}>{month}</div>}
      <div
        className={classNames(styles.imageBox, {
          [styles.rounded]: rounded,
          [styles.interactive]: Boolean(onClick),
        })}
        onMouseEnter={onMouseEnter}
        onMouseLeave={handleImageMouseLeave}
        onClick={layout === "list" ? undefined : onClick}
        onKeyDown={
          layout !== "list" && onClick
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onClick();
                }
              }
            : undefined
        }
        role={layout !== "list" && onClick ? "button" : undefined}
        tabIndex={layout !== "list" && onClick ? 0 : undefined}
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
            {name && <span className={styles.itemName} title={name}>{name}</span>}
            {artist && <span className={styles.artistName} title={artist}>{artist}</span>}
            {scrobbles && <span className={styles.scrobblesQty}><b>{scrobbles}</b> scrobbles</span>}
          </>
        )}
      </div>
    </div>
  );
}
