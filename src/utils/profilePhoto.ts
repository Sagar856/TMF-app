export interface ProfileCrop {
  zoom: number;
  x: number;
  y: number;
  rotation: number;
}

export interface CropPoint { x: number; y: number }
export const centeredCrop: ProfileCrop = { zoom: 1, x: 50, y: 50, rotation: 0 };

// Points are relative to the centre, in units of one displayed crop width.
export function moveProfileCrop(image: Pick<HTMLImageElement, 'naturalWidth' | 'naturalHeight'>,
  crop: ProfileCrop, from: CropPoint, to: CropPoint, factor = 1): ProfileCrop {
  const sideways = crop.rotation % 180 !== 0;
  const width = sideways ? image.naturalHeight : image.naturalWidth;
  const height = sideways ? image.naturalWidth : image.naturalHeight;
  const side = Math.min(width, height);
  const zoom = Math.min(3, Math.max(1, crop.zoom * factor));
  const shift = (size: number, position: number, start: number, end: number) => {
    const excess = size / side * zoom - 1;
    if (excess <= 0) return 50;
    const offset = (size / side * crop.zoom - 1) * (0.5 - position / 100);
    const next = end + (offset - start) * (zoom / crop.zoom);
    return Math.max(0, Math.min(100, 100 * (0.5 - next / excess)));
  };
  return { ...crop, zoom, x: shift(width, crop.x, from.x, to.x), y: shift(height, crop.y, from.y, to.y) };
}

export function validateProfilePhoto(file: File): void {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.');
  if (file.size > 5 * 1024 * 1024) throw new Error('File size exceeds the 5MB limit.');
}

export function drawProfileCrop(canvas: HTMLCanvasElement, image: HTMLImageElement, crop: ProfileCrop): void {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) throw new Error('Could not read this image. Please choose another file.');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Image editing is not supported on this device.');
  const side = canvas.width;
  const sideways = crop.rotation % 180 !== 0;
  const rotatedWidth = sideways ? height : width;
  const rotatedHeight = sideways ? width : height;
  const scale = Math.max(side / rotatedWidth, side / rotatedHeight) * crop.zoom;
  const offsetX = (rotatedWidth * scale - side) * (0.5 - crop.x / 100);
  const offsetY = (rotatedHeight * scale - side) * (0.5 - crop.y / 100);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, side, side);
  context.save();
  context.translate(side / 2 + offsetX, side / 2 + offsetY);
  context.rotate(crop.rotation * Math.PI / 180);
  context.drawImage(image, -width * scale / 2, -height * scale / 2, width * scale, height * scale);
  context.restore();
}

export function createProfileThumbnail(image: HTMLImageElement, crop: ProfileCrop): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  drawProfileCrop(canvas, image, crop);
  const thumbnail = canvas.toDataURL('image/jpeg', 0.8);
  if (!thumbnail.startsWith('data:image/jpeg') || thumbnail.length >= 100 * 1024) {
    throw new Error('Could not create a small profile photo. Please choose another image.');
  }
  return thumbnail;
}
