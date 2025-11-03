#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

// Error codes
#define JPEG_SUCCESS 0
#define JPEG_ERROR_INVALID_PARAM -1
#define JPEG_ERROR_INVALID_DATA  -2
#define JPEG_ERROR_MEMORY       -3
#define JPEG_ERROR_INCOMPLETE   -4
#define JPEG_ERROR_NO_SCANS     -5

// JPEG markers
#define M_PAD 0x00
#define M_RST0 0xD0
#define M_RST1 0xD1
#define M_RST2 0xD2
#define M_RST3 0xD3
#define M_RST4 0xD4
#define M_RST5 0xD5
#define M_RST6 0xD6
#define M_RST7 0xD7
#define M_SOI 0xD8
#define M_EOI 0xD9
#define M_SOS 0xDA
#define M_DRI 0xDD

typedef struct {
  const uint8_t *buffer;
  size_t buffer_size;
  size_t current_pos;
  int error_code;
} jpeg_parse_context_t;

typedef struct {
  size_t start_pos;
  size_t end_pos;
  int scan_number;
} scan_boundary_t;

// Context reading functions
static int read_one_context(jpeg_parse_context_t *ctx, uint8_t *c) {
  if (ctx->current_pos >= ctx->buffer_size) {
    return JPEG_ERROR_INCOMPLETE;
  }
  
  *c = ctx->buffer[ctx->current_pos++];
  return JPEG_SUCCESS;
}

static int read_two_context(jpeg_parse_context_t *ctx, uint16_t *s) {
  uint8_t c1, c2;
  int ret;
  
  ret = read_one_context(ctx, &c1);
  if (ret != JPEG_SUCCESS) return ret;
  
  ret = read_one_context(ctx, &c2);
  if (ret != JPEG_SUCCESS) return ret;
  
  if (s != NULL) {
    *s = (c1 << 8) | c2;
  }
  
  return JPEG_SUCCESS;
}

static int next_marker_context(jpeg_parse_context_t *ctx, uint8_t *result) {
  uint8_t c;
  int ret;

  /* Find 0xFF byte (marker head). */
  ret = read_one_context(ctx, &c);
  while (ret == JPEG_SUCCESS && c != 0xFF) {
    ret = read_one_context(ctx, &c);
  }
  if (ret != JPEG_SUCCESS)
    return ret;

  /* Get marker code, swallowing any duplicate FF bytes.
   * (extra FFs are legal as pad bytes)
   */
  do {
    ret = read_one_context(ctx, &c);
    if (ret != JPEG_SUCCESS)
      return ret;
  } while (c == 0xFF);

  /* 0x00 is not a valid marker code - it's padding */
  if (c == M_PAD) {
    /* This was just padding, continue looking for actual marker */
    return next_marker_context(ctx, result);
  }

  *result = c;
  return JPEG_SUCCESS;
}

static int skip_marker_context(jpeg_parse_context_t *ctx) {
  uint16_t length;
  int ret;

  /* Read marker length */
  ret = read_two_context(ctx, &length);
  if (ret != JPEG_SUCCESS)
    return ret;

  /* Length includes itself, must be at least 2 */
  if (length < 2)
    return JPEG_ERROR_INVALID_DATA;
  length -= 2;

  /* Skip length bytes */
  if (ctx->current_pos + length <= ctx->buffer_size) {
    ctx->current_pos += length;
    return JPEG_SUCCESS;
  }
  return JPEG_ERROR_INCOMPLETE;
}

static int skip_SOS_context(jpeg_parse_context_t *ctx) {
  uint8_t c;
  int ret;

  /* Since scan size is not known in advance it is parsed until we find a
   * new marker */

  /* Find 0xFF bytes inside current scan, these could be internal markers */

  for (;;) {
    ret = read_one_context(ctx, &c);
    while (ret == JPEG_SUCCESS && c != 0xFF) {
      ret = read_one_context(ctx, &c);
    }
    if (ret != JPEG_SUCCESS)
      return ret;

    do {
      ret = read_one_context(ctx, &c);
      if (ret != JPEG_SUCCESS)
        return ret;
    } while (c == 0xFF);

    switch (c) {
    case M_PAD:
      break; /* 0xFF was part of compressed stream and was 0x00 padded*/
    case M_RST0:
    case M_RST1:
    case M_RST2:
    case M_RST3:
    case M_RST4:
    case M_RST5:
    case M_RST6:
    case M_RST7:
      c = 0;
      break; /* Swallow eventual Restart Markers */
    default:
      break;
    }
    if (c != 0) {            /* The end of current scan has been reached */
      ctx->current_pos -= 2; /* Rollback for next_marker */
      break;                 /* Leave loop */
    }
  }
  return JPEG_SUCCESS;
}

// Debug version of find_scan_boundaries
static int debug_find_scan_boundaries(const uint8_t *data, size_t data_size,
                              scan_boundary_t **scans, int *scan_count) {
  jpeg_parse_context_t ctx = {data, data_size, 0, 0};
  scan_boundary_t *scan_list = NULL;
  int scans_found = 0;
  int ret;
  uint8_t marker;

  printf("Starting scan boundary detection, data_size: %zu\n", data_size);

  /* Initial allocation for up to 20 scans */
  scan_list = malloc(20 * sizeof(scan_boundary_t));
  if (scan_list == NULL) {
    return JPEG_ERROR_MEMORY;
  }

  /* Skip SOI marker */
  ret = read_two_context(&ctx, NULL);
  if (ret != JPEG_SUCCESS) {
    printf("Error reading SOI: %d\n", ret);
    free(scan_list);
    return ret;
  }
  printf("Skipped SOI marker, position: %zu\n", ctx.current_pos);

  /* Scan through markers */
  int marker_count = 0;
  while (ctx.current_pos < ctx.buffer_size) {
    size_t marker_start_pos = ctx.current_pos;
    ret = next_marker_context(&ctx, &marker);
    marker_count++;

    if (ret == JPEG_ERROR_INCOMPLETE) {
      printf("Incomplete marker %d at position %zu\n", marker_count, marker_start_pos);
      break;
    }

    if (ret != JPEG_SUCCESS) {
      printf("Error reading marker %d: %d\n", marker_count, ret);
      free(scan_list);
      return ret;
    }

    printf("Found marker 0x%02X at position %zu\n", marker, marker_start_pos);

    if (marker == M_EOI) {
      printf("Found EOI marker, ending scan\n");
      break;
    } else if (marker == M_SOS) {
      printf("Found SOS marker %d at position %zu\n", scans_found + 1, marker_start_pos);
      
      if (scans_found >= 20) {
        printf("Too many scans found\n");
        free(scan_list);
        return JPEG_ERROR_MEMORY;
      }

      scan_list[scans_found].start_pos = marker_start_pos;
      scan_list[scans_found].scan_number = scans_found + 1;

      /* Skip the scan data to find its end */
      size_t scan_start = ctx.current_pos;
      ret = skip_SOS_context(&ctx);
      
      if (ret == JPEG_ERROR_INCOMPLETE) {
        printf("Incomplete scan %d\n", scans_found + 1);
        break;
      }

      if (ret != JPEG_SUCCESS) {
        printf("Error finding end of scan %d: %d\n", scans_found + 1, ret);
        free(scan_list);
        return ret;
      }

      scan_list[scans_found].end_pos = ctx.current_pos;
      printf("Scan %d: start=%zu, end=%zu, length=%zu\n", 
             scans_found + 1, 
             scan_list[scans_found].start_pos, 
             scan_list[scans_found].end_pos,
             scan_list[scans_found].end_pos - scan_list[scans_found].start_pos);
      scans_found++;
    } else {
      printf("Skipping marker 0x%02X\n", marker);
      ret = skip_marker_context(&ctx);
      if (ret != JPEG_SUCCESS) {
        printf("Error skipping marker 0x%02X: %d\n", marker, ret);
        free(scan_list);
        return ret;
      }
    }
  }

  printf("Found %d complete scans\n", scans_found);
  *scans = scan_list;
  *scan_count = scans_found;
  return JPEG_SUCCESS;
}

// Main function
int process_jpeg_data(const uint8_t *data, size_t data_size,
                     uint8_t **output_data, size_t *output_size) {
  scan_boundary_t *scans = NULL;
  int scan_count = 0;
  int ret;
  int highest_scan;

  printf("Processing JPEG data, size: %zu\n", data_size);

  /* Validate input parameters */
  if (data == NULL || data_size == 0 || output_data == NULL || output_size == NULL) {
    return JPEG_ERROR_INVALID_PARAM;
  }

  /* Validate JPEG format */
  if (data[0] != 0xFF || data[1] != 0xD8) {
    printf("Invalid JPEG format: %02X %02X\n", data[0], data[1]);
    return JPEG_ERROR_INVALID_DATA;
  }
  printf("JPEG format validated\n");

  /* Find all scan boundaries */
  ret = debug_find_scan_boundaries(data, data_size, &scans, &scan_count);
  if (ret != JPEG_SUCCESS) {
    printf("find_scan_boundaries returned: %d\n", ret);
    return ret;
  }

  /* Check if any complete scans were found */
  if (scan_count == 0) {
    printf("No complete scans found\n");
    free(scans);
    *output_data = NULL;
    *output_size = 0;
    return 0;
  }

  /* Use the highest complete scan */
  highest_scan = scan_count - 1;
  printf("Using highest scan: %d\n", highest_scan + 1);

  size_t jpeg_size = scans[highest_scan].end_pos + 2; /* +2 for EOI marker */
  uint8_t *jpeg_data = malloc(jpeg_size);
  if (jpeg_data == NULL) {
    free(scans);
    return JPEG_ERROR_MEMORY;
  }

  /* Copy data up to end of scan */
  memcpy(jpeg_data, data, scans[highest_scan].end_pos);

  /* Add EOI marker */
  jpeg_data[scans[highest_scan].end_pos] = 0xFF;
  jpeg_data[scans[highest_scan].end_pos + 1] = 0xD9;

  *output_data = jpeg_data;
  *output_size = jpeg_size;

  /* Clean up scan list */
  free(scans);

  printf("Generated JPEG size: %zu\n", jpeg_size);
  return highest_scan + 1; /* Return scan level (1-based) */
}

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
  
  uint8_t *output = NULL;
  size_t output_size = 0;
  
  int result = process_jpeg_data(data, size, &output, &output_size);
  
  printf("Final result: %d\n", result);
  
  if (output && output_size > 0) {
    FILE *out = fopen("output_scan.jpg", "wb");
    if (out) {
      fwrite(output, 1, output_size, out);
      fclose(out);
      printf("Output written to output_scan.jpg (%zu bytes)\n", output_size);
    }
  }
  
  free(data);
  if (output) free(output);
  
  return 0;
}