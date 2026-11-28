# Likeup Project Analysis & Implementation Plan

## Project Overview
The Likeup project is a full-stack social media application with:
- **Frontend**: React + Vite (single-page app with routing)
- **Backend**: Express.js + Mongoose + MongoDB
- **Database**: MongoDB (Atlas cloud + local fallback)
- **Storage**: Cloudinary (primary) or R2/Cloudflare (fallback)
- **Auth**: JWT over HttpOnly cookies, bcrypt password hashing, email reset
- **Features**: Posts (text/image/video/reel), reels feed, chat, payments (demo), profile management

## Errors & Missing Dependencies Identified

### 1. Environment Configuration (CRITICAL)
| File | Issue | Impact |
|------|-------|--------|
| `backend/.env` | `JWT_SECRET=replace_this_with_a_long_random_secret` | Authentication will fail/be insecure |
| `backend/.env` | `MONGO_URI=mongodb://mdajmal99:mdajmal9999@...` | Credentials exposed; may not match actual Atlas cluster |
| `backend/.env.example` | Placeholder values for all secrets | New developers can't set up easily |
| Missing env vars | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM` | Password reset emails won't send |
| Missing env vars | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` | R2 storage throws "R2 not configured" error |

### 2. MongoDB Connection
- Backend uses `mongodb://` protocol (likely needs `mongodb+srv://` for Atlas)
- Retry logic present but will fail without valid connection string
- Fallback to local `127.0.0.1:27017/likeup` assumes local MongoDB is running

### 3. Storage Services
- **Cloudinary**: Currently configured with credentials in .env - will work if those are valid
- **R2/Cloudflare**: All placeholder values - will throw `R2_NOT_CONFIGURED` error on any media upload
- **Local fallback**: Present but limited to 50MB total per app.js config

### 4. Frontend-Backend Connection
- Frontend defaults API to `http://localhost:5001` (via `VITE_API_URL`)
- Backend CORS allows `http://localhost:5173` (Vite dev server) and `http://localhost:5001`
- API axios config uses `withCredentials: true` - requires cookie handling

### 5. Chat Feature
- Uses localStorage for chat state (not backend-persistent)
- `getUsers()` from `utils/storage` reads from browser `localStorage` demo data, NOT from API
- No real backend chat integration visible

### 6. Payments Feature
- Pure frontend demo with hardcoded data
- No real payment gateway integration
- Shows UPI/qr codes but doesn't process real transactions

### 7. Backup Files (DO NOT DELETE)
- `Create_backup.jsx` - keep as-is
- `likeup-current-state-before-flat-redesign.zip` - archive
- `likeup-pre-codex-backup.zip` - archive

### 8. Scripts
- `scripts/dev.js` - root dev script (referenced in package.json)
- `scripts/fixMedia.js` - referenced in backend package.json, existence unclear

## Implementation Plan

### Phase 1: Environment Setup (Priority: HIGH)
1. **Create proper `.env` files** based on `.env.example`:
   - Replace `JWT_SECRET` with a strong random value
   - Set valid `MONGO_URI` (Atlas `mongodb+srv://` OR local `mongodb://127.0.0.1:27017/likeup`)
   - Configure Cloudinary OR R2 (not both needed, but at least one)
   - Add email SMTP settings if password resets are needed
   
2. **Start MongoDB**:
   - Option A: Start local mongod.exe
   - Option B: Use MongoDB Atlas and update the connection string

3. **Configure Storage**:
   - **If using Cloudinary**: Verify `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` are valid
   - **If using R2**: Replace all `your_r2_*` placeholders with actual Cloudflare R2 credentials
   - Set `R2_MAX_VIDEO_SIZE_BYTES` appropriately (currently 15GB default)

### Phase 2: Backend Verification
4. **Test database connection**: `npm run check:db` from backend folder
5. **Verify API health**: `GET http://localhost:5001/api/health`
6. **Test auth routes**: Register/login with test users
7. **Check for errors** in console during startup

### Phase 3: Frontend Integration
8. **Ensure Vite env vars**: Create `.env.local` in frontend if needed with `VITE_API_URL`
9. **Test auth flow**: Login, protected routes, token cookies
10. **Test media upload**: Create post with image/video
11. **Test reels flow**: Upload and view reels

### Phase 4: Feature-Specific Testing
12. **Chat**: Test contact loading and basic functionality (note: uses localStorage demo data)
13. **Payments**: Understand it's a demo; test UPI QR generation
14. **Profile**: Update user info, change password
15. **Posts**: Create, like, comment, save, delete

### Phase 5: Known Issues & Workarounds
- **Password reset emails**: Without SMTP config, development mode returns a visible reset token (see `authController.js` line 211-213)
- **R2 uploads**: Will fail without proper credentials; fallback to Cloudinary or local storage
- **Cloudinary video transcoding**: `video` resource_type may need explicit format settings
- **Multipart upload**: R2 part size must be between 5MB and 5GB (currently 64MB default - good)

## Immediate Action Items

1. **Fix `.env` files** - Replace all placeholder secrets
2. **Start MongoDB** - Local or Atlas with valid credentials
3. **Choose storage provider** - Cloudinary (likely already configured) or configure R2
4. **Test `npm run dev:backend`** and `npm run dev --prefix frontend`**
5. **Verify `/api/health` endpoint returns healthy status**

Would you like me to start with Phase 1 - creating the proper environment configuration files?