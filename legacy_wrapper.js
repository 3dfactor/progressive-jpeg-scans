/**
 * Legacy Emscripten-based JPEG Processor
 * 
 * This module encapsulates the existing Emscripten-based implementation
 * for backward compatibility during the migration to standalone WASM.
 * 
 * Error Codes:
 * -1: Invalid JPEG data
 * -2: Premature end of file
 * -3: Invalid JPEG marker
 * -4: Memory allocation failed
 * -5: Stream not initialized
 * -6: Buffer too small
 */

/**
 * @typedef {Object} ProcessChunkResult
 * @property {number} scanLevel - The detected scan level
 * @property {Uint8Array} jpegData - The JPEG data for this scan
 * @property {string} dataURL - Base64 data URL for display
 */

class LegacyJPEGProcessor {
  constructor() {
    this.isInitialized = false;
    this.currentScanLevel = 0;
    this.moduleReady = false;
  }

  /**
   * Initialize the Emscripten module (check if ready)
   * @returns {Promise<boolean>} true if ready
   */
  async _ensureModuleReady() {
    if (this.moduleReady) {
      return true;
    }

    // Wait for Emscripten module to be ready
    if (typeof Module === 'undefined') {
      throw new Error('Emscripten Module not found. Make sure image_web.js is loaded.');
    }

    // Wait for module to be fully loaded
    if (typeof Module.calledRun === 'undefined' || Module.calledRun !== true) {
      await new Promise((resolve) => {
        const checkInterval = setInterval(() => {
          if (Module.calledRun === true) {
            clearInterval(checkInterval);
            resolve();
          }
        }, 10);
      });
    }

    this.moduleReady = true;
    return true;
  }

  /**
   * Initialize a new streaming session
   * @returns {boolean} true if initialization succeeded
   */
  async init() {
    try {
      await this._ensureModuleReady();
      
      const result = Module._init_jpeg_stream();
      this.isInitialized = result === 0;
      this.currentScanLevel = 0;
      return this.isInitialized;
    } catch (error) {
      console.error('Failed to initialize JPEG stream:', error);
      return false;
    }
  }

  /**
   * Process a chunk of JPEG data
   * @param {Uint8Array|ArrayBuffer} data - The data chunk to process
   * @returns {ProcessChunkResult|null} Object with scan information if a new scan is available, null otherwise
   */
  processChunk(data) {
    if (!this.isInitialized) {
      console.error('Stream not initialized. Call init() first.');
      return null;
    }

    if (!this.moduleReady) {
      console.error('Emscripten module not ready.');
      return null;
    }

    // Convert to Uint8Array if needed
    const dataArray = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    
    // Allocate memory in WASM heap
    const dataPtr = Module._malloc(dataArray.length);
    if (dataPtr === 0) {
      console.error('Failed to allocate memory for data chunk');
      return null;
    }

    try {
      Module.HEAPU8.set(dataArray, dataPtr);

      // Process the chunk
      const scanLevel = Module._process_jpeg_stream(dataPtr, dataArray.length);

      // Handle error codes (negative values)
      if (scanLevel < 0) {
        console.error('Error processing chunk:', this.getErrorMessage(scanLevel));
        return null;
      }

      // If we have a new complete scan, retrieve it
      if (scanLevel > this.currentScanLevel) {
        this.currentScanLevel = scanLevel;
        
        // Get the JPEG data
        const jpegDataPtr = Module._get_jpeg_data();
        const jpegDataSize = Module._get_jpeg_data_size();
        
        if (jpegDataPtr && jpegDataSize > 0) {
          // Copy the data from WASM heap
          const jpegData = new Uint8Array(Module.HEAPU8.buffer, jpegDataPtr, jpegDataSize).slice();
          
          return {
            scanLevel: scanLevel,
            jpegData: jpegData,
            dataURL: this.jpegToDataURL(jpegData)
          };
        }
      }

      return null;
    } catch (error) {
      console.error('Error in processChunk:', error);
      return null;
    } finally {
      // Always free the input data, even if an error occurred
      Module._free(dataPtr);
    }
  }

  /**
   * Convert JPEG data to data URL for display
   * @param {Uint8Array} jpegData - The JPEG data
   * @returns {string} Data URL
   */
  jpegToDataURL(jpegData) {
    try {
      const imageString = jpegData.reduce((data, byte) => {
        return data + String.fromCharCode(byte);
      }, '');
      const base64 = btoa(imageString);
      return `data:image/jpeg;base64,${base64}`;
    } catch (error) {
      console.error('Error converting JPEG to data URL:', error);
      return '';
    }
  }

  /**
   * Get error message for error code
   * @param {number} errorCode - The error code
   * @returns {string} Human-readable error message
   */
  getErrorMessage(errorCode) {
    const errorMessages = {
      '-1': 'Invalid JPEG data',
      '-2': 'Premature end of file',
      '-3': 'Invalid JPEG marker',
      '-4': 'Memory allocation failed',
      '-5': 'Stream not initialized',
      '-6': 'Buffer too small'
    };
    return errorMessages[errorCode.toString()] || `Unknown error (${errorCode})`;
  }

  /**
   * Clean up the streaming session
   */
  cleanup() {
    if (this.isInitialized) {
      Module._cleanup_jpeg_stream();
      this.isInitialized = false;
      this.currentScanLevel = 0;
    }
  }

  /**
   * Get the current scan level
   * @returns {number} Current scan level
   */
  getCurrentScanLevel() {
    return this.currentScanLevel;
  }

  /**
   * Check if the processor is ready
   * @returns {boolean} true if ready
   */
  isReady() {
    return this.moduleReady && this.isInitialized;
  }

  /**
   * Get memory usage statistics (legacy version)
   * @returns {Object} Memory usage info
   */
  getMemoryInfo() {
    if (!this.moduleReady || typeof Module === 'undefined') {
      return { error: 'Module not ready' };
    }

    return {
      heapSize: Module.HEAPU8.buffer.byteLength,
      type: 'Emscripten HEAPU8'
    };
  }
}

// Export for use in modules or make globally available
if (typeof module !== 'undefined' && module.exports) {
  module.exports = LegacyJPEGProcessor;
} else if (typeof window !== 'undefined') {
  window.LegacyJPEGProcessor = LegacyJPEGProcessor;
} else if (typeof self !== 'undefined') {
  self.LegacyJPEGProcessor = LegacyJPEGProcessor;
}