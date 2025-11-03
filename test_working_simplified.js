#!/usr/bin/env node

/**
 * Working Node.js test for simplified JPEG API
 */

const fs = require('fs');
const path = require('path');

class WorkingSimplifiedJPEGProcessor {
  constructor() {
    this.module = null;
    this.isLoaded = false;
  }

  async load() {
    if (this.isLoaded) {
      return;
    }

    try {
      // Set up Module for Node.js
      global.Module = {
        locateFile: (path) => path,
        wasmBinary: fs.readFileSync('./jsk_web_simplified.wasm')
      };
      
      // Load the module
      const Module = require('./jsk_web_simplified.js');
      
      // Wait for Module to be ready
      await new Promise((resolve) => {
        if (Module.calledRun) {
          resolve();
        } else {
          Module.onRuntimeInitialized = resolve;
        }
      });
      
      this.module = Module;
      this.isLoaded = true;

    } catch (error) {
      throw new Error(`Failed to load WASM module: ${error.message}`);
    }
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

    let dataPtr = null;
    let outputDataPtr = null;
    let outputSizePtr = null;

    try {
      // Allocate space for input data
      dataPtr = this.module._malloc(dataArray.length);
      if (dataPtr === 0) {
        throw new Error('Memory allocation failed for input data');
      }

      // Copy data to Emscripten heap
      this.module.HEAPU8.set(dataArray, dataPtr);
      
      // Allocate space for output parameters
      outputDataPtr = this.module._malloc(4);
      outputSizePtr = this.module._malloc(4);
      
      if (outputDataPtr === 0 || outputSizePtr === 0) {
        throw new Error('Memory allocation failed for output parameters');
      }

      // Call the WASM function
      const scanLevel = this.module._process_jpeg_data(
        dataPtr,
        dataArray.length,
        outputDataPtr,
        outputSizePtr
      );

      // Handle error codes
      if (scanLevel < 0) {
        const errorMessage = this._getErrorMessage(scanLevel);
        throw new Error(`JPEG processing failed: ${errorMessage}`);
      }

      // Get the pointers to the output data and size
      const resultDataPtrPtr = this.module.getValue(outputDataPtr, 'i32');
      const resultSizePtr = this.module.getValue(outputSizePtr, 'i32');
      
      // Get the actual output data and size
      const resultDataPtr = this.module.getValue(resultDataPtrPtr, 'i32');
      const resultDataSize = this.module.getValue(resultSizePtr, 'i32');

      let jpegData = null;
      if (scanLevel > 0 && resultDataPtr !== 0 && resultDataSize > 0) {
        jpegData = new Uint8Array(resultDataSize);
        jpegData.set(this.module.HEAPU8.subarray(resultDataPtr, resultDataPtr + resultDataSize));
        
        // Free the allocated result data
        this.module._free(resultDataPtr);
      }

      return {
        scanLevel: scanLevel,
        jpegData: jpegData
      };

    } finally {
      // Clean up allocated memory
      if (dataPtr !== null) this.module._free(dataPtr);
      if (outputDataPtr !== null) this.module._free(outputDataPtr);
      if (outputSizePtr !== null) this.module._free(outputSizePtr);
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
            const outputFilename = `working_simplified_scan_${result.scanLevel}_${filename}`;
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
    console.log('🚀 Starting Working Simplified JPEG API Tests');
    console.log('===============================================');
    
    try {
        // Initialize processor
        console.log('\n📦 Loading WASM module...');
        const processor = new WorkingSimplifiedJPEGProcessor();
        await processor.load();
        console.log('✅ WASM module loaded successfully');
        
        // Test with available test.jpg
        console.log('\n🧪 Testing with test.jpg...');
        const result = await testFile('test.jpg', processor);
        
        if (result.success) {
            console.log('\n🎉 Test completed successfully!');
            console.log(`   Scan level: ${result.scanLevel}`);
            console.log(`   Output size: ${result.outputSize} bytes`);
        } else {
            console.log('\n❌ Test failed:', result.error);
        }
        
    } catch (error) {
        console.error('\n💥 Fatal error:', error.message);
        console.error(error.stack);
        process.exit(1);
    }
}

// Run tests if called directly
if (require.main === module) {
    runTests();
}

module.exports = { WorkingSimplifiedJPEGProcessor, testFile, runTests };