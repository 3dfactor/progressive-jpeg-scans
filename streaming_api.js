/**
 * Progressive JPEG Streaming API
 * 
 * This module provides a high-level JavaScript interface for streaming JPEG processing
 * using WebAssembly modules. It automatically detects and uses standalone WASM when
 * available, with fallback to legacy Emscripten-based implementation.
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
    this.processor = null;
    this.useStandalone = false;
    this.isInitialized = false;
    this.currentScanLevel = 0;
    this.isReady = false;
  }

  /**
   * Initialize a new streaming session
   * Automatically detects and loads the best available implementation
   * @returns {Promise<boolean>} true if initialization succeeded
   */
  async init() {
    try {
      // Try to load and use standalone implementation first
      if (typeof StandaloneJPEGProcessor !== 'undefined') {
        try {
          this.processor = new StandaloneJPEGProcessor();
          await this.processor.load();
          this.useStandalone = true;
          console.log('Using standalone WASM implementation');
        } catch (standaloneError) {
          console.warn('Failed to load standalone WASM, trying legacy:', standaloneError.message);
          this.processor = null;
          this.useStandalone = false;
        }
      }

      // Fallback to legacy implementation if standalone failed or not available
      if (!this.processor) {
        if (typeof LegacyJPEGProcessor !== 'undefined') {
          this.processor = new LegacyJPEGProcessor();
          this.useStandalone = false;
          console.log('Using legacy Emscripten implementation');
        } else if (typeof Module !== 'undefined') {
          // Direct legacy fallback for backward compatibility
          this.processor = new LegacyJPEGProcessor();
          this.useStandalone = false;
          console.log('Using direct legacy implementation');
        } else {
          throw new Error('No JPEG processor implementation available');
        }
      }

      // Initialize the selected processor
      const success = await this.processor.init();
      this.isInitialized = success;
      this.isReady = success;
      
      if (success) {
        console.log('JPEG stream processor initialized successfully (' + (this.useStandalone ? 'standalone' : 'legacy') + ')');
      }
      
      return success;
    } catch (error) {
      console.error('Failed to initialize JPEG stream:', error);
      this.isInitialized = false;
      this.isReady = false;
      return false;
    }
  }

  /**
   * Process a chunk of JPEG data
   * @param {Uint8Array|ArrayBuffer} data - The data chunk to process
   * @returns {ProcessChunkResult|null} Object with scan information if a new scan is available, null otherwise
   */
  processChunk(data) {
    if (!this.isInitialized || !this.processor) {
      console.error('Stream not initialized. Call init() first.');
      return null;
    }

    try {
      const result = this.processor.processChunk(data);
      
      // Update current scan level if we got a result
      if (result && result.scanLevel > this.currentScanLevel) {
        this.currentScanLevel = result.scanLevel;
      }
      
      return result;
    } catch (error) {
      console.error('Error in processChunk:', error);
      return null;
    }
  }

  /**
   * Convert JPEG data to data URL for display
   * @param {Uint8Array} jpegData - The JPEG data
   * @returns {string} Data URL
   */
  jpegToDataURL(jpegData) {
    try {
      const imageString = jpegData.reduce(function(data, byte) {
        return data + String.fromCharCode(byte);
      }, '');
      const base64 = btoa(imageString);
      return 'data:image/jpeg;base64,' + base64;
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
    return errorMessages[errorCode.toString()] || ('Unknown error (' + errorCode + ')');
  }

  /**
   * Clean up the streaming session
   */
  cleanup() {
    if (this.isInitialized && this.processor) {
      this.processor.cleanup();
      this.isInitialized = false;
      this.currentScanLevel = 0;
      this.isReady = false;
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
  isProcessorReady() {
    return this.isReady && this.processor && this.processor.isReady();
  }

  /**
   * Get information about the current implementation
   * @returns {Object} Implementation info
   */
  getImplementationInfo() {
    return {
      type: this.useStandalone ? 'standalone' : 'legacy',
      ready: this.isProcessorReady(),
      scanLevel: this.currentScanLevel,
      initialized: this.isInitialized
    };
  }

  /**
   * Get memory usage statistics
   * @returns {Object} Memory usage info
   */
  getMemoryInfo() {
    if (this.processor && this.processor.getMemoryInfo) {
      return this.processor.getMemoryInfo();
    }
    return { error: 'Memory info not available' };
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
  
  if (!await processor.init()) {
    if (onError) {
      onError(new Error('Failed to initialize JPEG stream processor'));
    }
    return;
  }

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error('HTTP error! status: ' + response.status);
    }

    const reader = response.body.getReader();
    let done = false;

    while (!done) {
      const result = await reader.read();
      const value = result.value;
      done = result.done;

      if (value) {
        const scanResult = processor.processChunk(value);
        if (scanResult) {
          if (onScan) {
            onScan(scanResult.scanLevel, scanResult.dataURL, scanResult.jpegData);
          }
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
async function processFileStreaming(file, onScan, onComplete, onError, chunkSize) {
  if (chunkSize === undefined) {
    chunkSize = 8192;
  }
  
  const processor = new JPEGStreamProcessor();
  
  if (!await processor.init()) {
    if (onError) {
      onError(new Error('Failed to initialize JPEG stream processor'));
    }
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
        if (onScan) {
          onScan(result.scanLevel, result.dataURL, result.jpegData);
        }
      }
      
      offset += chunkSize;
      
      // Small delay to allow UI updates
      await new Promise(function(resolve) {
        setTimeout(resolve, 10);
      });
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
    JPEGStreamProcessor: JPEGStreamProcessor,
    fetchAndStreamJPEG: fetchAndStreamJPEG,
    processFileStreaming: processFileStreaming
  };
} else if (typeof window !== 'undefined') {
  window.JPEGStreamProcessor = JPEGStreamProcessor;
  window.fetchAndStreamJPEG = fetchAndStreamJPEG;
  window.processFileStreaming = processFileStreaming;
} else if (typeof self !== 'undefined') {
  self.JPEGStreamProcessor = JPEGStreamProcessor;
  self.fetchAndStreamJPEG = fetchAndStreamJPEG;
  self.processFileStreaming = processFileStreaming;
}