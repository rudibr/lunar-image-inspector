# Custom OpenCV.js build (lib/opencv.js)

`lib/opencv.js` is OpenCV 4.10.0 compiled to WebAssembly (single file) with only the
modules the page needs: core, imgproc, features2d (incl. SIFT) and calib3d.

`opencv_js.config.py` here is OpenCV's `platforms/js/opencv_js.config.py` with these additions:

- `'SIFT': ['create', 'getDefaultName']` in the features2d white list
- `estimateAffinePartial2D` in the calib3d white list

Build (Ubuntu, emscripten 3.1.6 from apt):

    git clone --branch 4.10.0 --depth 1 https://github.com/opencv/opencv.git
    cp opencv_js.config.py opencv/platforms/js/
    cd opencv
    python3 platforms/js/build_js.py ../out --build_wasm --emscripten_dir=/usr/share/emscripten \
      --cmake_option="-DBUILD_opencv_dnn=OFF" --cmake_option="-DBUILD_opencv_objdetect=OFF" \
      --cmake_option="-DBUILD_opencv_photo=OFF" --cmake_option="-DBUILD_opencv_video=OFF"
    # result: ../out/bin/opencv.js
