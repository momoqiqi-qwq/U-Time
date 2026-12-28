"""cli-anything-utime 的打包配置（PEP 420 命名空间包）。"""

from setuptools import find_namespace_packages, setup

setup(
    name="cli-anything-utime",
    version="1.0.0",
    description="U-Time 时间管理软件的 agent-native CLI：任务、时间块、导出、备份、撤销",
    author="lyl (momoni / lele)",
    python_requires=">=3.10",
    packages=find_namespace_packages(include=["cli_anything.*"]),
    package_data={"cli_anything.utime": ["skills/*.md"]},
    include_package_data=True,
    install_requires=["click>=8.0"],
    extras_require={"test": ["pytest>=7.0"]},
    entry_points={
        "console_scripts": [
            "cli-anything-utime=cli_anything.utime.utime_cli:main",
        ],
    },
    classifiers=[
        "Programming Language :: Python :: 3",
        "Operating System :: OS Independent",
        "Environment :: Console",
    ],
)
