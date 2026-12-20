import AVFoundation
import ImageIO

// 사용: swift gif2mp4.swift in.gif out.mp4 maxHeight
let a = CommandLine.arguments
let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, nil)!
let first = CGImageSourceCreateImageAtIndex(src, 0, nil)!
let k = min(1.0, Double(a[3])! / Double(first.height))
let w = Int(Double(first.width) * k) / 2 * 2, h = Int(Double(first.height) * k) / 2 * 2
let out = URL(fileURLWithPath: a[2])
try? FileManager.default.removeItem(at: out)
let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
  AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: w * h * 4]])
let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB,
  kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
writer.add(input)
writer.startWriting()
writer.startSession(atSourceTime: .zero)
var t = 0.0
for i in 0..<CGImageSourceGetCount(src) {
  autoreleasepool {
    let img = CGImageSourceCreateImageAtIndex(src, i, nil)!
    let p = CGImageSourceCopyPropertiesAtIndex(src, i, nil) as! [CFString: Any]
    let g = p[kCGImagePropertyGIFDictionary] as? [CFString: Any]
    let d = (g?[kCGImagePropertyGIFUnclampedDelayTime] as? Double) ?? 0.1
    var pb: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, ad.pixelBufferPool!, &pb)
    CVPixelBufferLockBaseAddress(pb!, [])
    let c = CGContext(data: CVPixelBufferGetBaseAddress(pb!), width: w, height: h, bitsPerComponent: 8,
      bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
    c.interpolationQuality = .high
    c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    c.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    CVPixelBufferUnlockBaseAddress(pb!, [])
    while !input.isReadyForMoreMediaData { usleep(2000) }
    ad.append(pb!, withPresentationTime: CMTime(seconds: t, preferredTimescale: 600))
    t += d > 0.01 ? d : 0.1
  }
}
input.markAsFinished()
writer.endSession(atSourceTime: CMTime(seconds: t, preferredTimescale: 600))
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
print(writer.status == .completed ? "ok" : "fail \(String(describing: writer.error))")
