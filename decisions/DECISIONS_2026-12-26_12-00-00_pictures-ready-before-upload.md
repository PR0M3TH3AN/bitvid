# Pictures are made ready before upload

- The step sits where the file is handed to the storage, so every storage gets the same: R2, S3 and Blossom.
- Longest side 1,600 pixels, banners 2,000, never larger than the picture is. JPEG; WebP where something is see-through, PNG where the browser can't write WebP.
- Moving GIF, PNG and WebP pictures would stand still if they were drawn. They keep their frames as they are, and only the frames and what is needed to show them are sent.
- A picture that can't be made ready isn't uploaded. There is no way around it to the chosen file.
- Some browsers hand back made-up colours from a canvas. That is noticed, and the page says so.
- A picture in a message goes through the same step only when it isn't encrypted.
