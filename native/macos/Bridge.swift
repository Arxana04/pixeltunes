import Foundation

let group = CommandLine.arguments[1]
guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { exit(1) }
print(url.path)
