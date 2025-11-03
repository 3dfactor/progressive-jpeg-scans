#!/usr/bin/env node

/**
 * Node.js-specific test for simplified JPEG API
 * Uses direct WebAssembly instantiation
 */

const fs = require('fs');
const path = require('path');

class NodeSimplifiedJPEGProcessor {
  constructor() {
    this.wasmModule = null;
    this.memory = null;
    this.exports = null;
    this.isLoaded = false;
    this.heapOffset = 1024;
  }

  async load() {
    if (this.isLoaded) {
      return;
    }

    try {
      // Read WASM file directly
      const wasmBuffer = fs.readFileSync(path.join(__dirname, 'jsk_web_simplified.wasm'));
      
      // Create WebAssembly memory
      this.memory = new WebAssembly.Memory({
        initial: 256,    // 16MB (256 * 64KB pages)
        maximum: 2048,   // 128MB (2048 * 64KB pages)
      });

      // Create WASM instance
      const wasmModule = await WebAssembly.instantiate(wasmBuffer, {
        env: {
          memory: this.memory,
          abort: () => { throw new Error('WASM abort'); }
        }
      });

      this.wasmModule = wasmModule.instance;
      this.exports = this.wasmModule.exports;
      this.isLoaded = true;

      // Initialize heap pointer (start from a safe location)
      this.heapOffset = 4096; // Start after static data

    } catch (error) {
      throw new Error(`Failed to load WASM module: ${error.message}`);
    }
  }

  /**
   * Allocate memory in WASM for data
   */
  _allocateInWasm(dataArray) {
    const dataSize = dataArray.length;
    const dataPtr = this.heapOffset;
    this.heapOffset += Math.ceil((dataSize + 3) / 4) * 4; // Align to 4 bytes
    
    if (this.heapOffset >= this.memory.buffer.byteLength) {
      throw new Error('Out of memory');
    }

    // Copy data to WASM memory
    const wasmMemory = new Uint8Array(this.memory.buffer);
    wasmMemory.set(dataArray, dataPtr);

    return dataPtr;
  }

  /**
   * Get 32-bit value from WASM memory
   */
  _getUint32(offset) {
    const wasmMemory = new DataView(this.memory.buffer);
    return wasmMemory.getUint32(offset, true); // little-endian
  }

  /**
   * Get result data from WASM memory
   */
  _getResultData(ptr, size) {
    if (ptr === 0 || size === 0) {
      return null;
    }

    const wasmMemory = new Uint8Array(this.memory.buffer);
    const result = new Uint8Array(size);
    result.set(wasmMemory.subarray(ptr, ptr + size));
    return result;
  }

  /**
   * Process complete JPEG data to extract the highest scan level
   */
  async processJpeg(data) {
    if (!this.isLoaded) {
      throw new Error('WASM module not loaded. Call load() first.');
    }

    // Convert input to Uint8Array
    let dataArray;
    if (data instanceof ArrayBuffer) {
      dataArray = new Uint8Array(data);
    } else if (data instanceof Uint8Array) {
      dataArray = data;
    } else if (Buffer.isBuffer(data)) {
      dataArray = new Uint8Array(data);
    } else {
      throw new Error('Data must be Uint8Array, ArrayBuffer, or Buffer');
    }

    if (dataArray.length === 0) {
      throw new Error('Empty data provided');
    }

    let dataPtr = 0;

    try {
      // Allocate space for input data
      dataPtr = this._allocateInWasm(dataArray);
      
      // Allocate space for output parameters (using stack allocation)
      const outputDataPtrOffset = this.heapOffset;
      this.heapOffset += 4; // pointer to output data pointer
      const outputSizePtrOffset = this.heapOffset;
      this.heapOffset += 4; // pointer to output size pointer

      // Call the WASM function
      const scanLevel = this.exports.process_jpeg_data(
        dataPtr,
        dataArray.length,
        outputDataPtrOffset,
        outputSizePtrOffset
      );

      // Handle error codes
      if (scanLevel < 0) {
        const errorMessage = this._getErrorMessage(scanLevel);
        throw new Error(`JPEG processing failed: ${errorMessage}`);
      }

      // Get the pointers to the output data and size
      const resultDataPtrPtr = this._getUint32(outputDataPtrOffset);
      const resultSizePtr = this._getUint32(outputSizePtrOffset);
      
      // Get the actual output data and size
      const resultDataPtr = this._getUint32(resultDataPtrPtr);
      const resultDataSize = this._getUint32(resultSizePtr);

      let jpegData = null;
      if (scanLevel > 0 && resultDataPtr !== 0 && resultDataSize > 0) {
        jpegData = this._getResultData(resultDataPtr, resultDataSize);
      }

      return {
        scanLevel: scanLevel,
        jpegData: jpegData
      };

    } finally {
      // No cleanup needed for simple stack allocation
    }
  }

  /**
   * Convert error codes to human-readable messages
   */
  _getErrorMessage(errorCode) {
    switch (errorCode) {
      case -1: return 'Invalid parameters';
      case -2: return 'Invalid JPEG data';
      case -3: return 'Memory allocation failed';
      case -4: return 'Incomplete JPEG data';
      case -5: return 'No complete scans found';
      default: return `Unknown error code: ${errorCode}`;
    }
  }

  /**
   * Check if the processor is ready
   */
  isReady() {
    return this.isLoaded;
  }
}

async function testFile(filename, processor) {
    console.log(`\nTesting ${filename}...`);
    
    try {
        // Read file
        const filePath = path.join(__dirname, filename);
        if (!fs.existsSync(filePath)) {
            console.log(`  ⚠️  File not found: ${filename}`);
            return { success: false, error: 'File not found' };
        }
        
        const fileBuffer = fs.readFileSync(filePath);
        console.log(`  📁 File size: ${fileBuffer.length} bytes`);
        
        // Process with simplified API
        const result = await processor.processJpeg(fileBuffer);
        
        console.log(`  ✅ Processing successful`);
        console.log(`  📊 Scan level: ${result.scanLevel}`);
        
        if (result.jpegData) {
            console.log(`  📤 Output size: ${result.jpegData.length} bytes`);
            
            // Save output file
            const outputFilename = `node_simplified_scan_${result.scanLevel}_${filename}`;
            fs.writeFileSync(outputFilename, Buffer.from(result.jpegData));
            console.log(`  💾 Saved as: ${outputFilename}`);
        } else {
            console.log(`  ⚠️  No complete scans found`);
        }
        
        return { success: true, scanLevel: result.scanLevel, outputSize: result.jpegData ? result.jpegData.length : 0 };
        
    } catch (error) {
        console.log(`  ❌ Error: ${error.message}`);
        return { success: false, error: error.message };
    }
}

async function runTests() {
    console.log('🚀 Starting Node.js Simplified JPEG API Tests');
    console.log('============================================');
    
    try {
        // Initialize processor
        console.log('\n📦 Loading WASM module...');
        const processor = new NodeSimplifiedJPEGProcessor();
        await processor.load();
        console.log('✅ WASM module loaded successfully');
        
        // Test files
        const testFiles = [
            'test_scan_001.jpg',
            'test_scan_002.jpg',
            'test_scan_004.jpg',
            'test_scan_006.jpg',
            'test_scan_007.jpg',
            'test_scan_010.jpg',
            'test_scan_011.jpg'
        ];
        
        let successCount = 0;
        let totalTests = testFiles.length;
        const results = [];
        
        for (const filename of testFiles) {
            const result = await testFile(filename, processor);
            results.push({ filename, ...result });
            if (result.success) successCount++;
        }
        
        // Summary
        console.log('\n📊 Test Results Summary');
        console.log('========================');
        console.log(`Total tests: ${totalTests}`);
        console.log(`Successful: ${successCount}`);
        console.log(`Failed: ${totalTests - successCount}`);
        console.log(`Success rate: ${Math.round((successCount / totalTests) * 100)}%`);
        
        // Detailed results
        console.log('\n📋 Detailed Results:');
        results.forEach(result => {
            const status = result.success ? '✅' : '❌';
            const scanInfo = result.success ? ` (scan ${result.scanLevel}, ${result.outputSize} bytes)` : '';
            console.log(`${status} ${result.filename}${scanInfo}`);
        });
        
        // Error summary
        const failures = results.filter(r => !r.success);
        if (failures.length > 0) {
            console.log('\n❌ Failed Tests:');
            failures.forEach(result => {
                console.log(`  ${result.filename}: ${result.error}`);
            });
        }
        
    } catch (error) {
        console.error('\n💥 Fatal error:', error.message);
        process.exit(1);
    }
}

// Run tests if called directly
if (require.main === module) {
    runTests();
}

module.exports = { NodeSimplifiedJPEGProcessor, testFile, runTests };