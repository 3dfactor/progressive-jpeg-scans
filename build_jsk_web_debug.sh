#!/bin/bash

emcc jsk_web.c -g -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpg","_init_jpeg_stream","_process_jpeg_stream","_get_jpeg_data","_get_jpeg_data_size","_cleanup_jpeg_stream","_malloc","_free"]' \
  -s EXPORTED_RUNTIME_METHODS='["ccall","cwrap","getValue","setValue","HEAPU8","FS"]'
