/**
 * Node.js/Express Backend - Video Frame Extraction Service
 *
 * This is a standalone Express server that can extract frames from video URLs
 * and return them as base64-encoded PNG images.
 *
 * Installation:
 * 1. npm init -y
 * 2. npm install express cors fluent-ffmpeg sharp axios
 * 3. sudo apt-get install ffmpeg  # Ubuntu/Debian
 *    brew install ffmpeg         # macOS
 *    # or download from https://ffmpeg.org/download.html for Windows
 * 4. node extract-frames-backend.js
 *
 * Deployment:
 * - Railway: https://railway.app/
 * - Render: https://render.com/
 * - Heroku: https://www.heroku.com/
 * - DigitalOcean App Platform: https://www.digitalocean.com/
 */

const express = require('express');
const cors = require('cors');
const ffmpeg = require('fluent-ffmpeg');
const sharp = require('sharp');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Create temp directory for video downloads
const TEMP_DIR = path.join(__dirname, 'temp');
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

// Set ffmpeg path (adjust based on your system)
// On most Linux: ffmpeg is in PATH
// On macOS with Homebrew: might need explicit path
// const ffmpeg = require('@ffmpeg-installer/ffmpeg');
// ffmpeg.setFfmpegPath(ffmpeg.path);

/**
 * Health check endpoint
 */
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'frame-extraction' });
});

/**
 * Extract frames from video URL
 * POST /api/extract-frames
 *
 * Request body:
 * {
 *   videoUrl: string,      // URL to video file
 *   frameCount: number,    // Number of frames to extract (1-20)
 *   skipSeconds?: number   // Skip first N seconds (default: 2)
 * }
 *
 * Response:
 * {
 *   frames: string[],      // Base64-encoded PNG images
 *   success: boolean,
 *   error?: string
 * }
 */
app.post('/api/extract-frames', async (req, res) => {
  const { videoUrl, frameCount = 8, skipSeconds = 2 } = req.body;

  // Validation
  if (!videoUrl) {
    return res.status(400).json({
      success: false,
      error: 'videoUrl is required',
    });
  }

  if (frameCount < 1 || frameCount > 20) {
    return res.status(400).json({
      success: false,
      error: 'frameCount must be between 1 and 20',
    });
  }

  const sessionId = uuidv4();
  const videoPath = path.join(TEMP_DIR, `${sessionId}.mp4`);

  try {
    console.log(`[${sessionId}] Starting frame extraction for: ${videoUrl}`);

    // Step 1: Download video
    console.log(`[${sessionId}] Downloading video...`);
    await downloadVideo(videoUrl, videoPath);

    // Step 2: Get video duration
    const duration = await getVideoDuration(videoPath);
    console.log(`[${sessionId}] Video duration: ${duration}s`);

    // Step 3: Calculate frame extraction times
    const frameTimes = calculateFrameTimes(duration, frameCount, skipSeconds);
    console.log(`[${sessionId}] Extracting ${frameCount} frames at: ${frameTimes.join('s, ')}s`);

    // Step 4: Extract frames
    const frames = await extractFrames(videoPath, frameTimes);
    console.log(`[${sessionId}] Successfully extracted ${frames.length} frames`);

    // Step 5: Clean up temp file
    fs.unlinkSync(videoPath);

    res.json({
      success: true,
      frames,
      metadata: {
        videoDuration: duration,
        frameCount: frames.length,
        extractedAt: frameTimes,
      },
    });
  } catch (error) {
    console.error(`[${sessionId}] Error:`, error.message);

    // Clean up temp file if exists
    if (fs.existsSync(videoPath)) {
      fs.unlinkSync(videoPath);
    }

    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * Download video from URL to temporary file
 */
async function downloadVideo(url, filepath) {
  const response = await axios({
    method: 'get',
    url: url,
    responseType: 'stream',
    timeout: 60000, // 60 second timeout
  });

  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(filepath);

    response.data.pipe(file);

    file.on('finish', () => {
      file.close();
      resolve();
    });

    file.on('error', (err) => {
      file.close();
      fs.unlink(filepath, () => {}); // Delete file on error
      reject(err);
    });

    response.data.on('error', reject);
  });
}

/**
 * Get video duration using ffprobe
 */
async function getVideoDuration(videoPath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(videoPath, (err, metadata) => {
      if (err) reject(err);
      else resolve(metadata.format.duration);
    });
  });
}

/**
 * Calculate frame extraction times
 * Distributes frames evenly across video after skipping initial seconds
 */
function calculateFrameTimes(duration, frameCount, skipSeconds) {
  const usableDuration = Math.max(0, duration - skipSeconds);
  const interval = usableDuration / (frameCount + 1); // Add 1 to avoid edges

  const times = [];
  for (let i = 1; i <= frameCount; i++) {
    const time = Math.floor(skipSeconds + i * interval);
    times.push(time);
  }

  return times;
}

/**
 * Extract frames at specified times
 * Returns array of base64-encoded PNG images
 */
async function extractFrames(videoPath, times) {
  const framePromises = times.map((time) => extractSingleFrame(videoPath, time));
  return Promise.all(framePromises);
}

/**
 * Extract single frame at specific timestamp
 */
async function extractSingleFrame(videoPath, timestamp) {
  const framePath = path.join(TEMP_DIR, `frame_${Date.now()}_${Math.random()}.png`);

  return new Promise((resolve, reject) => {
    ffmpeg(videoPath)
      .on('end', async () => {
        try {
          // Read frame file and convert to base64
          const imageData = fs.readFileSync(framePath);
          const base64 = imageData.toString('base64');

          // Clean up temp file
          fs.unlinkSync(framePath);

          resolve(base64);
        } catch (err) {
          reject(err);
        }
      })
      .on('error', (err) => {
        if (fs.existsSync(framePath)) fs.unlinkSync(framePath);
        reject(err);
      })
      .screenshots({
        timestamps: [timestamp],
        filename: path.basename(framePath),
        folder: TEMP_DIR,
        size: '640x360', // Resize for faster processing and lower bandwidth
      });
  });
}

/**
 * Health status endpoint with detailed info
 */
app.get('/api/status', (req, res) => {
  res.json({
    service: 'frame-extraction',
    status: 'running',
    port: PORT,
    capabilities: {
      maxFrames: 20,
      maxVideoSize: '500MB',
      supportedFormats: ['mp4', 'avi', 'mov', 'mkv', 'flv', 'wmv'],
      outputFormat: 'base64 PNG',
    },
  });
});

/**
 * Error handling middleware
 */
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    success: false,
    error: err.message,
  });
});

/**
 * 404 handler
 */
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint not found',
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`✓ Frame extraction service running on http://localhost:${PORT}`);
  console.log(`✓ Health check: GET http://localhost:${PORT}/health`);
  console.log(`✓ Extract frames: POST http://localhost:${PORT}/api/extract-frames`);
  console.log(`✓ Status: GET http://localhost:${PORT}/api/status`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  process.exit(0);
});
