/*
 * jsk_web_simplified.c
 *
 * Copyright (C) 2013, Frederic Kayser.
 * Modified for WASM export by Karl Thibault, 2019.
 * Simplified for stateless processing by OpenCode, 2025.
 */

#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

/*
 * JPEG markers consist of one or more 0xFF bytes, followed by a marker
 * code (which is not 0xFF).
 */

#define M_PAD 0x00              /* Padding byte used when 0xFF is found in compressed data */
#define M_RST0 0xD0 /* Restart Markers 0-7, related to DRI */
#define M_RST1 0xD1
#define M_RST2 0xD2
#define M_RST3 0xD3
#define M_RST4 0xD4
#define M_RST5 0xD5
#define M_RST6 0xD6
#define M_RST7 0xD7
#define M_SOI 0xD8 /* Start of Image */
#define M_EOI 0xD9 /* End of Image */
#define M_SOS 0xDA /* Start of Scan (size is not known) */
#define M_DRI 0xDD /* Define Restart Interval */

#define local static /* for local function definitions */

/* Error codes for simplified API */
#define JPEG_SUCCESS 0
#define JPEG_ERROR_INVALID_PARAM -1  /* Invalid parameters */
#define JPEG_ERROR_INVALID_DATA  -2  /* Not a valid JPEG */
#define JPEG_ERROR_MEMORY       -3  /* Memory allocation failed */
#define JPEG_ERROR_INCOMPLETE   -4  /* Truncated JPEG */
#define JPEG_ERROR_NO_SCANS     -5  /* No complete scans found */

/* JPEG parsing context for stateless processing */
typedef struct {
  const uint8_t *buffer;
  size_t buffer_size;
  size_t current_pos;
  int error_code;
} jpeg_parse_context_t;

/* Scan boundary information */
typedef struct {
  size_t start_pos;
  size_t end_pos;
  int scan_number;
} scan_boundary_t;

/* Context-aware parsing functions */
static int read_two_context(jpeg_parse_context_t *ctx, uint16_t *result) {
  if ((ctx->current_pos + 1) < ctx->buffer_size) {
    uint16_t beammeup;
    beammeup = ctx->buffer[ctx->current_pos++] << 8;
    beammeup += ctx->buffer[ctx->current_pos++];
    *result = beammeup;
    return JPEG_SUCCESS;
  }
  return JPEG_ERROR_INCOMPLETE;
}

static int read_one_context(jpeg_parse_context_t *ctx, uint8_t *result) {
  if (ctx->current_pos < ctx->buffer_size) {
    *result = (uint8_t)(ctx->buffer[ctx->current_pos++]);
    return JPEG_SUCCESS;
  }
  return JPEG_ERROR_INCOMPLETE;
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

/* Validate basic JPEG format */
static int validate_jpeg_format(const uint8_t *data, size_t data_size) {
  if (data == NULL || data_size < 2) {
    return JPEG_ERROR_INVALID_PARAM;
  }

  /* Check for SOI marker (0xFFD8) */
  if (data[0] != 0xFF || data[1] != 0xD8) {
    return JPEG_ERROR_INVALID_DATA;
  }

  return JPEG_SUCCESS;
}

/* Find all scan boundaries in a JPEG */
static int find_scan_boundaries(const uint8_t *data, size_t data_size,
                              scan_boundary_t **scans, int *scan_count) {
  jpeg_parse_context_t ctx = {data, data_size, 0, 0};
  scan_boundary_t *scan_list = NULL;
  int scans_found = 0;
  int ret;
  uint8_t marker;

  /* Initial allocation for up to 10 scans (reasonable default) */
  scan_list = malloc(10 * sizeof(scan_boundary_t));
  if (scan_list == NULL) {
    return JPEG_ERROR_MEMORY;
  }

  /* Skip SOI marker */
  ret = read_two_context(&ctx, NULL); /* We already validated SOI */
  if (ret != JPEG_SUCCESS) {
    free(scan_list);
    return ret;
  }

  /* Scan through markers */
  while (ctx.current_pos < ctx.buffer_size) {
    size_t marker_start_pos = ctx.current_pos;
    ret = next_marker_context(&ctx, &marker);

    if (ret == JPEG_ERROR_INCOMPLETE) {
      /* Truncated JPEG, use what we have */
      break;
    }

    if (ret != JPEG_SUCCESS) {
      free(scan_list);
      return ret;
    }

    if (marker == M_EOI) {
      /* End of image found */
      break;
    } else if (marker == M_SOS) {
      /* Start of scan found */
      if (scans_found >= 10) {
        /* Need to expand the scan list */
        scan_boundary_t *new_list = realloc(scan_list, (scans_found + 10) * sizeof(scan_boundary_t));
        if (new_list == NULL) {
          free(scan_list);
          return JPEG_ERROR_MEMORY;
        }
        scan_list = new_list;
      }

      scan_list[scans_found].start_pos = marker_start_pos;
      scan_list[scans_found].scan_number = scans_found + 1;

      /* Skip the scan data to find its end */
      ret = skip_SOS_context(&ctx);
      if (ret == JPEG_ERROR_INCOMPLETE) {
        /* Incomplete scan - don't count it */
        break;
      }

      if (ret != JPEG_SUCCESS) {
        free(scan_list);
        return ret;
      }

      scan_list[scans_found].end_pos = ctx.current_pos;
      scans_found++;
    } else {
      /* Other marker - skip it */
      ret = skip_marker_context(&ctx);
      if (ret != JPEG_SUCCESS) {
        free(scan_list);
        return ret;
      }
    }
  }

  *scans = scan_list;
  *scan_count = scans_found;
  return JPEG_SUCCESS;
}

/* Generate a complete JPEG up to a specific scan */
static int generate_scan_jpeg(const uint8_t *data, size_t data_size,
                            const scan_boundary_t *scan,
                            uint8_t **output_data, size_t *output_size) {
  size_t jpeg_size = scan->end_pos + 2; /* +2 for EOI marker */
  uint8_t *jpeg_data;

  jpeg_data = malloc(jpeg_size);
  if (jpeg_data == NULL) {
    return JPEG_ERROR_MEMORY;
  }

  /* Copy data up to end of scan */
  memcpy(jpeg_data, data, scan->end_pos);

  /* Add EOI marker */
  jpeg_data[scan->end_pos] = 0xFF;
  jpeg_data[scan->end_pos + 1] = 0xD9;

  *output_data = jpeg_data;
  *output_size = jpeg_size;

  return JPEG_SUCCESS;
}

/**
 * Process complete JPEG data to extract the highest available scan level
 * 
 * data: pointer to complete JPEG data buffer
 * data_size: size of the JPEG data
 * output_data: pointer to receive allocated output JPEG data (caller must free)
 * output_size: pointer to receive size of output data
 * 
 * Returns: scan level (0 if no complete scans found, >0 for scan number)
 *          negative value on error
 */
int process_jpeg_data(const uint8_t *data, size_t data_size,
                     uint8_t **output_data, size_t *output_size) {
  scan_boundary_t *scans = NULL;
  int scan_count = 0;
  int ret;
  int highest_scan;

  /* Validate input parameters */
  if (data == NULL || data_size == 0 || output_data == NULL || output_size == NULL) {
    return JPEG_ERROR_INVALID_PARAM;
  }

  /* Validate JPEG format */
  ret = validate_jpeg_format(data, data_size);
  if (ret != JPEG_SUCCESS) {
    return ret;
  }

  /* Find all scan boundaries */
  ret = find_scan_boundaries(data, data_size, &scans, &scan_count);
  if (ret != JPEG_SUCCESS) {
    return ret;
  }

  /* Check if any complete scans were found */
  if (scan_count == 0) {
    free(scans);
    *output_data = NULL;
    *output_size = 0;
    return 0; /* No complete scans found */
  }

  /* Use the highest complete scan */
  highest_scan = scan_count - 1;
  ret = generate_scan_jpeg(data, data_size, &scans[highest_scan], output_data, output_size);

  /* Clean up scan list */
  free(scans);

  if (ret != JPEG_SUCCESS) {
    return ret;
  }

  return highest_scan + 1; /* Return scan level (1-based) */
}

/* Include Emscripten memory functions */
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif