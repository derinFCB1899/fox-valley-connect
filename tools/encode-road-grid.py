"""Pipe extract-road-mask.cjs here to emit assets/road-grid.js."""
import sys
import base64
import numpy as np
from scipy.ndimage import distance_transform_edt

width, height = 1200, 1035
mask = np.frombuffer(sys.stdin.buffer.read(), dtype=np.uint8).reshape((height, width))
weights = np.minimum(15, np.round(distance_transform_edt(mask))).astype(np.uint8).ravel()
runs = bytearray()
value, count = int(weights[0]), 0
for item in weights:
    item = int(item)
    if item != value or count == 255:
        runs.extend((count, value))
        value, count = item, 0
    count += 1
runs.extend((count, value))
packed = base64.b64encode(runs).decode()
print("'use strict';")
print('// Derived from the SVG artwork; see tools/extract-road-mask.cjs.')
print(f"const roadGrid = {{width:{width},height:{height},x:500,y:0,step:2,rle:'{packed}'}};")
print('Road raster cells: '+str(int(mask.sum())),file=sys.stderr)
