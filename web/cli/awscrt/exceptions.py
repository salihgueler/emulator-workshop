class AwsCrtError(Exception):
    def __init__(self, code=0, name="", message=""):
        super().__init__(message)
        self.code = code
        self.name = name
        self.message = message
