import ExpoModulesCore
import UIKit

public class ReverieScreenModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ReverieScreen")

    Function("cornerRadius") { () -> Double in
      guard let radius = UIScreen.main.value(forKey: "_displayCornerRadius") as? CGFloat else {
        return 0
      }
      return Double(radius)
    }
  }
}
