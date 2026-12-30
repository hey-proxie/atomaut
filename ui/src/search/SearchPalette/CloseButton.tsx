import type { CloseButtonProps } from "./CloseButton.types.ts";

/**
 * The Close button, which shows the Esc key and the word Close.
 * @param props the button's props
 * @param props.onClose closes the palette
 */
export function CloseButton({ onClose }: CloseButtonProps) {
  return <button type="button" className="search-close" aria-label="Close search" onClick={onClose}><span className="search-close-key">Esc</span><span className="search-close-word">Close</span></button>;
}
