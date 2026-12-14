// 本机可选文字识别，只读标准输入，只向标准输出写入标注 JSON。
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>

int main(void) {
    @autoreleasepool {
        NSData *file = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        if (!file.length) return 1;
        VNImageRequestHandler *reader = [[VNImageRequestHandler alloc] initWithData:file options:@{}];
        VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
        request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
        request.recognitionLanguages = @[@"zh-Hans", @"en-US"];
        request.usesLanguageCorrection = NO;
        request.minimumTextHeight = 0.006;
        NSError *err = nil;
        if (![reader performRequests:@[request] error:&err]) return 2;
        NSMutableArray *labels = [NSMutableArray array];
        for (VNRecognizedTextObservation *observation in request.results) {
            VNRecognizedText *candidate = [observation topCandidates:1].firstObject;
            if (!candidate || candidate.string.length > 40 || candidate.confidence < .35) continue;
            CGRect bounds = observation.boundingBox;
            [labels addObject:@{@"text":candidate.string, @"score":@(candidate.confidence),
              @"x":@(CGRectGetMidX(bounds)), @"y":@(1-CGRectGetMidY(bounds))}];
            if (labels.count == 300) break;
        }
        NSData *out = [NSJSONSerialization dataWithJSONObject:labels options:0 error:&err];
        if (!out) return 3;
        [[NSFileHandle fileHandleWithStandardOutput] writeData:out];
    }
    return 0;
}
