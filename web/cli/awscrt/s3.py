from awscrt import _missing


def is_optimized_for_system():
    return False


def get_recommended_throughput_target_gbps():
    return None


__getattr__ = _missing("s3")
