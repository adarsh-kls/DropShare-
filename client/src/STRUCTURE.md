# Client source map

## Components

- `components/layout/Navbar.jsx` — app navigation and persistent light/dark theme toggle.
- `components/layout/Footer.jsx` — shared footer.
- `components/layout/AppLayout.jsx` — wraps a page with the navbar, main region, and footer.
- `components/share/ShareForm.jsx` — share-form wrapper; `pages/Home.jsx` owns its state, validation, and submit logic.
- `components/share/FileDropzone.jsx` — select or drag files into a share.
- `components/share/FileList.jsx` — display selected files, sizes, totals, and remove actions.
- `components/share/ShareSuccess.jsx` — display the created codeword, one-time deletion token, and share details.
- `components/retrieve/RetrieveForm.jsx` — codeword form wrapper; `pages/RetrieveShare.jsx` owns lookup state and API calls.
- `components/retrieve/PasswordForm.jsx` — submit the password required to unlock a protected share.
- `components/retrieve/ContentPreview.jsx` — preview container for retrieved content.
- `components/retrieve/FileCard.jsx` — preview and download an individual retrieved file.
- `components/common/Button.jsx` — shared button wrapper with the project's default button style.
- `components/common/Modal.jsx` — accessible dialog shell with Escape and backdrop close handling.
- `components/common/Loader.jsx` — accessible loading/status message.

## Pages, services, and entry points

- `pages/Home.jsx` — landing page and create-share flow, including validation, upload progress, and success state.
- `pages/CreateShare.jsx` — `/create` entry that opens and scrolls to the share creation form.
- `pages/RetrieveShare.jsx` — retrieve by codeword, unlock password-protected shares, copy text, preview images, and download files.
- `pages/DeleteSharePage.jsx` — delete a share using its private deletion token.
- `pages/NotFound.jsx` — fallback page for unknown routes.
- `services/shareService.js` — create, retrieve, verify, delete, and download share API operations.
- `services/api.js` — Axios API client and health endpoint helper.
- `App.jsx` — route definitions.
- `main.jsx` — React mount, router, and global styles.
