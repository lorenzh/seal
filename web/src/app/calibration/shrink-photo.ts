const LONGEST_SIDE = 2000;

/**
 * Makes a photo small enough to send, as JPEG whatever the phone took. Drawing it again also leaves
 * out what the camera wrote into the file, like the place.
 */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This browser cannot read the photo. Try a JPEG');
  });
  const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => {
    const done = (blob: Blob | null) =>
      blob ? resolve(blob) : reject(new Error('The photo could not be prepared'));
    canvas.toBlob(done, 'image/jpeg', 0.88);
  });
}
