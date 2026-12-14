/** Image data for embedding as cell attachments */
export interface ImageData {
  /** MIME type (e.g. 'image/png') */
  mime: string;
  /** Base64-encoded image data */
  data: string;
  /** The image file's name, which the attachment is named after; the url's last part, if not given */
  name?: string;
}
