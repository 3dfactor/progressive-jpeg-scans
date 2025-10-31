/**
 * Progressive JPEG Streaming API
 * 
 * This module provides a high-level JavaScript interface for streaming JPEG processing
 * using the WebAssembly module.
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

class JPEGStreamProcessor {
  constructor() {
    this.isInitialized = false;
    this.currentScanLevel = 0;
  }

  /**
   * Initialize a new streaming session
   * @returns {boolean} true if initialization succeeded
   */
  init() {
    try {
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
    const imageString = jpegData.reduce((data, byte) => {
      return data + String.fromCharCode(byte);
    }, '');
    const base64 = btoa(imageString);
    return `data:image/jpeg;base64,${base64}`;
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
}

/**
 * Fetch and process a JPEG progressively from a URL
 * @param {string} url - The URL to fetch
 * @param {Function} onScan - Callback function called when a new scan is available: (scanLevel, dataURL) => {}
 * @param {Function} onComplete - Callback function called when processing is complete
 * @param {Function} onError - Callback function called on error: (error) => {}
 * @returns {Promise<void>}
 */
async function fetchAndStreamJPEG(url, onScan, onComplete, onError) {
  const processor = new JPEGStreamProcessor();
  
  if (!processor.init()) {
    onError(new Error('Failed to initialize JPEG stream processor'));
    return;
  }

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const reader = response.body.getReader();
    let done = false;

    while (!done) {
      const { value, done: streamDone } = await reader.read();
      done = streamDone;

      if (value) {
        const result = processor.processChunk(value);
        if (result) {
          onScan(result.scanLevel, result.dataURL, result.jpegData);
        }
      }
    }

    if (onComplete) {
      onComplete(processor.getCurrentScanLevel());
    }
  } catch (error) {
    console.error('Error in fetchAndStreamJPEG:', error);
    if (onError) {
      onError(error);
    }
  } finally {
    processor.cleanup();
  }
}

/**
 * Process a file progressively (simulating streaming by chunking)
 * @param {File} file - The file to process
 * @param {Function} onScan - Callback function called when a new scan is available: (scanLevel, dataURL) => {}
 * @param {Function} onComplete - Callback function called when processing is complete
 * @param {Function} onError - Callback function called on error: (error) => {}
 * @param {number} chunkSize - Size of chunks to process (default: 8KB)
 * @returns {Promise<void>}
 */
async function processFileStreaming(file, onScan, onComplete, onError, chunkSize = 8192) {
  const processor = new JPEGStreamProcessor();
  
  if (!processor.init()) {
    onError(new Error('Failed to initialize JPEG stream processor'));
    return;
  }

  try {
    const buffer = await file.arrayBuffer();
    const data = new Uint8Array(buffer);
    
    // Process in chunks to simulate streaming
    let offset = 0;
    while (offset < data.length) {
      const chunk = data.slice(offset, Math.min(offset + chunkSize, data.length));
      const result = processor.processChunk(chunk);
      
      if (result) {
        onScan(result.scanLevel, result.dataURL, result.jpegData);
      }
      
      offset += chunkSize;
      
      // Small delay to allow UI updates
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    if (onComplete) {
      onComplete(processor.getCurrentScanLevel());
    }
  } catch (error) {
    console.error('Error in processFileStreaming:', error);
    if (onError) {
      onError(error);
    }
  } finally {
    processor.cleanup();
  }
}

// Export for use in modules or make globally available
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    JPEGStreamProcessor,
    fetchAndStreamJPEG,
    processFileStreaming
  };
}
