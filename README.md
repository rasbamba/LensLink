# LensLink

Use a phone as a live camera and capture frames on a computer. No accounts or microphone required.

## Set up once with GitHub and Render

1. Extract the ZIP. Create a GitHub repository and upload the contents of LensLink. Make sure package.json and server.js appear at the root of your repository.
2. On Render, create a Node web service connected to that repository. Set the build command to `npm ci` and start command to `npm start`. Choose a plan you are comfortable with. Use one instance because pairing is kept in memory. A render.yaml is also included for Blueprint deployments.
3. Open the resulting HTTPS address on the computer. Do not open index.html directly.

## View and capture

1. Connect the phone and computer to the same Wi-Fi. Avoid guest networks with device isolation.
2. Scan the computer's QR code using the phone's built-in camera. Open the link in Chrome on Android or Safari on iPhone. The link can also be copied and sent privately. It expires after five minutes or one use.
3. Only approve a pairing you initiated. Tap Start camera, allow access and keep the phone unlocked with the page visible. The rear camera is preferred. Flip requests the other camera. Light appears only when the browser reports torch support.
4. For a tooth close-up, keep the phone outside your mouth and move it slowly until the image is in focus. Center the tooth before zooming. Digital zoom crops the frame and does not increase detail.
5. On the computer click Capture. Exit full screen to see the gallery. Download JPG saves a frame at the received resolution after cropping. Closing or refreshing the tab discards unsaved captures.
6. Disconnect on either device to stop sharing. To reconnect, generate a fresh code on the computer.

## Connection and privacy

WebRTC sends video directly between browsers. The server exchanges connection details over HTTPS and generates QR codes. It does not record video or store captures. Keep the link private. Only use a server you trust. No STUN or TURN service is configured. If pairing succeeds but video fails, check VPNs, firewall policies and Wi-Fi client isolation. Try a different shared network.

## Local development

Install Node.js 22 or 24, run `npm ci` and `npm start`, then open http://localhost:3000. For a same-computer test paste the pairing link into another tab. For two devices use a trusted HTTPS host with the original Host header preserved. A localhost link points back to the device opening it.

## Updating from 1.0 to 1.1

Extract this archive and replace the files at the root of your existing repository in one commit. Keep the existing Render service. Deploy the latest commit if automatic deployment is off. Refresh the viewer and look for the private link field below the QR code. This version uses HTTP POST requests for pairing and an SVG QR image. If the pairing server is unavailable, choose New pairing. Keep the link private and never post it in screenshots.
