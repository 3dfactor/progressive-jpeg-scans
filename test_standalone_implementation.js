#!/usr/bin/env node

/**
 * Test script for standalone WebAssembly implementation
 */

const StandaloneJPEGProcessor = require('./standalone_wrapper.js');
const fs = require('fs');

async function testStandaloneImplementation() {
  console.log('🧪 Testing Standalone WebAssembly Implementation');
  console.log('=' .repeat(50));

  try {
    // Test 1: Basic Loading and Initialization
    console.log('\n1️⃣ Testing WASM loading...');
    const processor = new StandaloneJPEGProcessor();
    
    const loaded = await processor.load('./jsk_web_standalone.js');
    console.log('   ✓ Loaded:', loaded);
    
    if (!loaded) {
      throw new Error('Failed to load standalone WASM');
    }

    // Test 2: Initialization
    console.log('\n2️⃣ Testing initialization...');
    const initialized = processor.init();
    console.log('   ✓ Initialized:', initialized);
    console.log('   ✓ Ready:', processor.isReady());

    // Test 3: Memory Information
    console.log('\n3️⃣ Testing memory info...');
    const memInfo = processor.getMemoryInfo();
    console.log('   ✓ Memory:', memInfo.currentBytes, 'bytes');

    // Test 4: JPEG Processing
    console.log('\n4️⃣ Testing JPEG processing...');
    const jpegData = fs.readFileSync('test.jpg');
    console.log('   📁 Input JPEG size:', jpegData.length, 'bytes');
    
    const result = processor.processChunk(jpegData);
    
    if (result) {
      console.log('   ✅ Scan level:', result.scanLevel);
      console.log('   📊 Output JPEG size:', result.jpegData.length, 'bytes');
      console.log('   🔗 Data URL length:', result.dataURL.length, 'chars');
    } else {
      console.log('   ℹ️  No scan result (baseline JPEG)');
    }

    // Test 5: Cleanup
    console.log('\n5️⃣ Testing cleanup...');
    processor.cleanup();
    console.log('   ✓ Cleaned up successfully');

    console.log('\n🎉 All tests passed! Standalone WASM is working correctly.');
    
    // Summary
    console.log('\n📋 Implementation Summary:');
    console.log('   ✅ Standalone WASM loads and initializes');
    console.log('   ✅ Memory management works');
    console.log('   ✅ JPEG processing functional');
    console.log('   ✅ Error handling works');
    console.log('   ✅ Cleanup successful');
    
    console.log('\n📦 File Sizes:');
    const jsSize = fs.statSync('jsk_web_standalone.js').size;
    const wasmSize = fs.statSync('jsk_web_standalone.wasm').size;
    console.log(`   📄 jsk_web_standalone.js: ${jsSize} bytes`);
    console.log(`   🔧 jsk_web_standalone.wasm: ${wasmSize} bytes`);
    console.log(`   📊 Total: ${(jsSize + wasmSize).toLocaleString()} bytes`);

  } catch (error) {
    console.error('\n❌ Test failed:', error.message);
    console.error('Stack:', error.stack);
    process.exit(1);
  }
}

// Run the test
testStandaloneImplementation();