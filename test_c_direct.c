#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

// Copy the function declarations from jsk_web.c
#define JPEG_SUCCESS 0
#define JPEG_ERROR_INVALID_PARAM -1
#define JPEG_ERROR_INVALID_DATA  -2
#define JPEG_ERROR_MEMORY       -3
#define JPEG_ERROR_INCOMPLETE   -4
#define JPEG_ERROR_NO_SCANS     -5

// Copy the function signature
int process_jpeg_data(const uint8_t *data, size_t data_size,
                     uint8_t **output_data, size_t *output_size);

int main() {
  FILE *f = fopen("test.jpg", "rb");
  if (!f) {
    printf("Could not open test.jpg\n");
    return 1;
  }
  
  fseek(f, 0, SEEK_END);
  size_t size = ftell(f);
  fseek(f, 0, SEEK_SET);
  
  uint8_t *data = malloc(size);
  fread(data, 1, size, f);
  fclose(f);
  
  uint8_t *output_data = NULL;
  size_t output_size = 0;
  
  printf("Calling process_jpeg_data with data size: %zu\n", size);
  printf("output_data pointer before: %p\n", (void*)output_data);
  printf("output_size before: %zu\n", output_size);
  
  int result = process_jpeg_data(data, size, &output_data, &output_size);
  
  printf("Result: %d\n", result);
  printf("output_data pointer after: %p\n", (void*)output_data);
  printf("output_size after: %zu\n", output_size);
  
  if (result > 0 && output_data != NULL && output_size > 0) {
    FILE *out = fopen("test_output.jpg", "wb");
    if (out) {
      fwrite(output_data, 1, output_size, out);
      fclose(out);
      printf("Output written to test_output.jpg (%zu bytes)\n", output_size);
    }
    free(output_data);
  } else {
    printf("No output generated\n");
  }
  
  free(data);
  
  return 0;
}