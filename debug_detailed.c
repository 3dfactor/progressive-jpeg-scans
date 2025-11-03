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
#define M_SOI 0xD8
#define M_EOI 0xD9
#define M_SOS 0xDA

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

  *result = c;
  return JPEG_SUCCESS;
}

static int skip_marker_context(jpeg_parse_context_t *ctx) {
  uint16_t length;
  int ret;

  printf("    skip_marker_context: starting at pos %zu\n", ctx->current_pos);

  /* Read marker length */
  ret = read_two_context(ctx, &length);
  if (ret != JPEG_SUCCESS) {
    printf("    skip_marker_context: failed to read length: %d\n", ret);
    return ret;
  }

  printf("    skip_marker_context: marker length = %u\n", length);

  /* Length includes itself, must be at least 2 */
  if (length < 2) {
    printf("    skip_marker_context: invalid length %u\n", length);
    return JPEG_ERROR_INVALID_DATA;
  }
  length -= 2;

  /* Skip length bytes */
  if (ctx->current_pos + length <= ctx->buffer_size) {
    printf("    skip_marker_context: skipping %u bytes, new pos %zu\n", length, ctx->current_pos + length);
    ctx->current_pos += length;
    return JPEG_SUCCESS;
  }
  printf("    skip_marker_context: would exceed buffer, current_pos=%zu, length=%u, buffer_size=%zu\n", ctx->current_pos, length, ctx->buffer_size);
  return JPEG_ERROR_INCOMPLETE;
}

static int skip_SOS_context(jpeg_parse_context_t *ctx) {
  uint8_t c;
  int ret;

  printf("    skip_SOS_context: starting at pos %zu\n", ctx->current_pos);

  /* Since scan size is not known in advance it is parsed until we find a
   * new marker */

  /* Find 0xFF bytes inside current scan, these could be internal markers */

  for (;;) {
    ret = read_one_context(ctx, &c);
    while (ret == JPEG_SUCCESS && c != 0xFF) {
      ret = read_one_context(ctx, &c);
    }
    if (ret != JPEG_SUCCESS) {
      printf("    skip_SOS_context: failed to find 0xFF: %d\n", ret);
      return ret;
    }

    do {
      ret = read_one_context(ctx, &c);
      if (ret != JPEG_SUCCESS) {
        printf("    skip_SOS_context: failed to read marker code: %d\n", ret);
        return ret;
      }
    } while (c == 0xFF);

    printf("    skip_SOS_context: found potential marker 0x%02X\n", c);

    switch (c) {
    case M_PAD:
      printf("    skip_SOS_context: this is padding, continuing\n");
      break; /* 0xFF was part of compressed stream and was 0x00 padded*/
    case 0xD0: case 0xD1: case 0xD2: case 0xD3:
    case 0xD4: case 0xD5: case 0xD6: case 0xD7:
      printf("    skip_SOS_context: this is restart marker, continuing\n");
      c = 0;
      break; /* Swallow eventual Restart Markers */
    default:
      printf("    skip_SOS_context: this is real marker, ending scan\n");
      break;
    }
    if (c != 0) {            /* The end of current scan has been reached */
      ctx->current_pos -= 2; /* Rollback for next_marker */
      printf("    skip_SOS_context: rollback to pos %zu\n", ctx->current_pos);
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
    printf("\nLoop iteration %d, starting at pos %zu\n", marker_count, marker_start_pos);
    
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
      printf("Skipping marker 0x%02X using skip_marker_context\n", marker);
      ret = skip_marker_context(&ctx);
      if (ret != JPEG_SUCCESS) {
        printf("Error skipping marker 0x%02X: %d\n", marker, ret);
        free(scan_list);
        return ret;
      }
      printf("After skip_marker_context, position is %zu\n", ctx.current_pos);
    }
  }

  printf("Found %d complete scans\n", scans_found);
  *scans = scan_list;
  *scan_count = scans_found;
  return JPEG_SUCCESS;
}

// Main function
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
  
  scan_boundary_t *scans = NULL;
  int scan_count = 0;
  
  int result = debug_find_scan_boundaries(data, size, &scans, &scan_count);
  
  printf("Final result: %d\n", result);
  
  free(data);
  if (scans) free(scans);
  
  return 0;
}